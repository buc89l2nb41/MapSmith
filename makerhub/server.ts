// MapSmith as a MakerHub plugin: stdio MCP server (contract 1). No ports are opened.
// The editor (npm start) and the editor-bridge MCP server (npm run mcp) are unchanged; this is a separate entry.
// Rule: no .default() in schemas (defaults are filled in code). MapSmith has no paid tools, but the rule is kept.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { runJob, log, HUB_MODE, OUTPUT_DIR, PluginError } from "./hub.ts";
import type { Extra, Job } from "./hub.ts";
import { PRESETS, RANGES, LABELS, RES_OPTIONS, DEFAULT_SPEC, merge, validateSpec } from "../src/core/spec.js";
import { applyOps, partCatalog } from "../src/scene/patch.js";
import { normalizeScene, validateScene, buildScene } from "../src/scene/scene.js";
import { runSceneChecks } from "../src/scene/checks.js";
import { renderSceneViews, renderOne, materialShots } from "./scene-render.ts";
import { loadUserGenerators } from "../src/scene/assets/user.mjs";
import { loadUserParts } from "../src/scene/partsUser.mjs";
import { Maps, EXAMPLES, cleanTitle } from "../server/maps.mjs";
import { userParts } from "../src/scene/partgen.js";
import { writeBake } from "../src/bake/write.mjs";
import { newBrief, normalizeBrief, applyAnswer, nextStep, confirmGate, reopen, guideText } from "../src/scene/brief.js";
import { addRef, refPalette, refLayout, refCompare, sceneSketch, materialStats } from "../src/ref/refs.mjs";
import { closeDecoder } from "../src/ref/decode.mjs";
import { checkGlbFile } from "../src/ext/run.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = new McpServer({ name: "mapsmith", version: "0.1.0" });
const inside = (file: string, dir: string) => { const r = path.relative(dir, file); return !!r && !r.startsWith("..") && !path.isAbsolute(r); };

// Run generation in a worker; cancelling terminates it.
function runWorker(job: Job, data: Record<string, unknown>, steps: number): Promise<{ files: string[]; summary: any }> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./gen-worker.mjs", import.meta.url), { workerData: { ...data, dir: job.dir } });
    const stop = () => { w.terminate(); reject(new PluginError("cancelled", "취소했습니다.")); };
    if (job.signal.aborted) return stop();
    job.signal.addEventListener("abort", stop, { once: true });
    w.on("message", (m: any) => {
      if (m.type === "progress") job.progress(m.step, steps, m.message);
      if (m.type === "done") { job.signal.removeEventListener("abort", stop); resolve(m); }
    });
    w.on("error", (e) => { job.signal.removeEventListener("abort", stop); reject(new PluginError("internal", String(e?.message || e))); });
    w.on("exit", (code) => { if (code !== 0 && !job.signal.aborted) reject(new PluginError("internal", `작업 스레드가 ${code}로 끝났습니다.`)); });
  });
}

const specInput = {
  preset: z.string().max(32).optional().describe("예시 이름: field, highlands, lakeland, woods (없으면 field)"),
  spec: z.record(z.any()).optional().describe("맵 설정 JSON. preset 위에 덮어씁니다."),
  seed: z.number().int().min(0).max(99999).optional().describe("시드. 주면 이 값으로 바꿉니다."),
  res: z.number().int().optional().describe("격자 크기: 127, 253, 505"),
};
function buildSpec(args: { preset?: string; spec?: Record<string, unknown>; seed?: number; res?: number }) {
  const name = args.preset ?? "field";
  if (!(PRESETS as any)[name]) throw new PluginError("bad_input", `없는 예시입니다: ${name}. 쓸 수 있는 예시: ${Object.keys(PRESETS).join(", ")}`);
  let s: any = merge((PRESETS as any)[name], args.spec || {});
  if (args.seed !== undefined) s.seed = args.seed;
  if (args.res !== undefined) s.res = args.res;
  const errs = validateSpec(s);
  if (errs.length) throw new PluginError("bad_input", errs.join(" "));
  return s;
}

// ---------- list_presets ----------
const listShape = {};
server.registerTool("list_presets", {
  title: "예시·값 목록",
  description: "MapSmith 예시 맵 설정과 값의 범위·뜻을 presets.json으로 씁니다. 맵을 만들기 전에 봅니다. 돈이 들지 않습니다.",
  inputSchema: listShape,
}, (args, extra) => runJob({ tool: "list_presets", args, extra: extra as unknown as Extra, paid: false, schema: z.object(listShape) }, async (job) => {
  await job.progress(0, 1, "목록을 모으는 중입니다");
  fs.writeFileSync(path.join(job.dir, "presets.json"), JSON.stringify({ presets: PRESETS, defaults: DEFAULT_SPEC, ranges: RANGES, labels: LABELS, resOptions: RES_OPTIONS }, null, 2) + "\n");
  job.files.push("presets.json");
  await job.progress(1, 1, `끝났습니다. 예시 ${Object.keys(PRESETS).length}개`);
  return { files: ["presets.json"] };
}));

// ---------- generate_map ----------
server.registerTool("generate_map", {
  title: "맵 만들고 내보내기",
  description: "시드와 설정으로 3D 필드 맵(지형, 침식, 강, 장소, 길, 나무·바위)을 만들고 검사한 뒤 heightmap.png(16bit), splat.png, placement.json, terrain.glb, map.json, preview.png로 내보냅니다. 같은 입력이면 같은 해시입니다. 돈이 들지 않습니다.",
  inputSchema: specInput,
}, (args, extra) => runJob({ tool: "generate_map", args, extra: extra as unknown as Extra, paid: false, schema: z.object(specInput) }, async (job) => {
  const spec = buildSpec(args);
  await job.progress(0, 4, "준비하는 중입니다");
  const r = await runWorker(job, { mode: "generate", spec }, 4);
  job.files.push(...r.files);
  await job.progress(4, 4, `끝났습니다. 검사 ${r.summary.passed}/${r.summary.total}, 해시 ${r.summary.hash}`);
  return { files: r.files };
}));

// ---------- render_map ----------
server.registerTool("render_map", {
  title: "전/후 그림",
  description: "맵을 위에서 본 그림 두 장을 만듭니다: before.png(노이즈만), after.png(침식·길·배치, 노란 선은 도보 경로). 검사 요약 report.json도 씁니다. 돈이 들지 않습니다.",
  inputSchema: specInput,
}, (args, extra) => runJob({ tool: "render_map", args, extra: extra as unknown as Extra, paid: false, schema: z.object(specInput) }, async (job) => {
  const spec = buildSpec(args);
  await job.progress(0, 4, "준비하는 중입니다");
  const r = await runWorker(job, { mode: "render", spec }, 4);
  job.files.push(...r.files);
  await job.progress(4, 4, `끝났습니다. 검사 ${r.summary.passed}/${r.summary.total}`);
  return { files: r.files };
}));

// ---------- check_map ----------
const checkShape = { dir: z.string().max(400).describe("map.json이 있는 내보내기 폴더 (MapSmith 폴더 기준 또는 절대 경로)") };
server.registerTool("check_map", {
  title: "내보낸 맵 다시 검사",
  description: "내보낸 폴더의 map.json 설정으로 맵을 다시 만들어 해시가 같은지(재현성) 보고, 검사 결과를 report.json으로 씁니다. 판정이 실패여도 작업은 done이고 결과는 report.json의 ok에 있습니다. 돈이 들지 않습니다.",
  inputSchema: checkShape,
}, (args, extra) => runJob({ tool: "check_map", args, extra: extra as unknown as Extra, paid: false, schema: z.object(checkShape) }, async (job) => {
  const dir = path.resolve(ROOT, args.dir);
  const file = path.join(dir, "map.json");
  if (!(inside(file, ROOT) || inside(file, OUTPUT_DIR)) || !fs.existsSync(file)) throw new PluginError("bad_input", `map.json을 찾지 못했습니다: ${args.dir}`);
  let meta: any;
  try { meta = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw new PluginError("bad_input", "map.json을 읽지 못했습니다."); }
  if (!meta.spec) throw new PluginError("bad_input", "map.json에 spec이 없습니다.");
  await job.progress(0, 3, "다시 만드는 중입니다");
  const r = await runWorker(job, { mode: "check", spec: meta.spec, expectHash: meta.hash }, 3);
  job.files.push(...r.files);
  await job.progress(3, 3, `끝났습니다. 해시 ${r.summary.sameHash ? "같음" : "다름"}, 검사 ${r.summary.passed}/${r.summary.total}`);
  return { files: r.files };
}));

const NL = String.fromCharCode(10);
// agent-written shapes (parts/gen, assets/gen; checked before use), read again when a file changed
let shapesSeen = "";
async function loadShapes() {
  const now = ["parts", "assets"].flatMap((d) => { const p = path.join(ROOT, d, "gen"); return fs.existsSync(p) ? fs.readdirSync(p).map((f) => `${d}/${f} ${fs.statSync(path.join(p, f)).mtimeMs}`) : []; }).join();
  if (now === shapesSeen) return;
  shapesSeen = now;
  await loadUserGenerators(ROOT);
  await loadUserParts(ROOT);
}
await loadShapes();

// ---- "내 맵" (server/maps.mjs): map:<name> is the person's own map. It is changed in place; an open editor shows it at once. ----
const maps = new Maps(ROOT);
const EDITOR = (process.env.MAPSMITH_EDITOR_URL || "http://127.0.0.1:5190").replace(/\/$/, "");
const START_HELP = `켜는 법: MakerHub 터미널에서 아래 명령을 실행합니다 (에이전트는 terminal_run으로, 사람 승인 뒤). 휴대폰에서도 열려면 이렇게 MakerHub 터미널에서 켜야 합니다.${NL}  cd "${ROOT}"; npm start`;
function mapOf(file?: string): string | null {
  const m = /^map:([\w-]+)$/.exec(file || "")?.[1];
  if (m) return m;
  const f = path.resolve(ROOT, file || ""), name = path.basename(f, ".scene.json"); // the path of a map also means the map (an example: the file itself, as before)
  try { return file && !(name in EXAMPLES) && maps.find(name) && path.relative(maps.find(name)!, f) === "" ? name : null; } catch { return null; }
}
const makingNow = async (name: string) => { try { const r: any = await (await fetch(`${EDITOR}/api/ask`, { signal: AbortSignal.timeout(1500) })).json(); return r.running && r.map === name; } catch { return false; } };
const tryMap = <T>(f: () => T): T => { try { return f(); } catch (e: any) { throw new PluginError("bad_input", String(e?.message || e)); } };
function writeMap(scene: any) { if (maps.has(scene.name)) maps.keep(scene.name); tryMap(() => maps.write(scene)); }
const projectGame = (project?: string, folder?: string) => (project ? tryMap(() => maps.connect(project, folder)).key : null);
// ======================= scenes (conversation workflow, file based) =======================
const sceneSource = {
  file: z.string().max(400).optional().describe("내 맵은 map:<이름> (이름은 map_list에서 봅니다). 그 밖에는 장면 파일 경로 (MapSmith 폴더 기준, 예: scenes/caldera.scene.json)"),
  scene: z.record(z.any()).optional().describe("장면 JSON 자체 (file 대신)"),
  brief: z.string().max(48).optional().describe("브리프 이름: 주면 결과(새 장면 파일, 보여 준 그림, 굽기)를 그 브리프에 적습니다"),
};
async function loadScene(args: { file?: string; scene?: Record<string, unknown> }) {
  const map = args.scene ? null : mapOf(args.file);
  if (map) tryMap(() => maps.sync(map));
  await loadShapes();
  if (map) return normalizeScene({ ...tryMap(() => maps.read(map)), name: map });
  if (args.scene) return normalizeScene(args.scene);
  if (!args.file) throw new PluginError("bad_input", "file이나 scene 중 하나가 필요합니다.");
  const f = path.resolve(ROOT, args.file);
  if (!(inside(f, ROOT) || inside(f, OUTPUT_DIR)) || !fs.existsSync(f)) throw new PluginError("bad_input", `장면 파일을 찾지 못했습니다: ${args.file}`);
  try { return normalizeScene(JSON.parse(fs.readFileSync(f, "utf8"))); } catch { throw new PluginError("bad_input", "장면 파일을 읽지 못했습니다."); }
}
function sceneChecks(scene: any, built: any) {
  const f = path.join(ROOT, "profiles", `${String(scene.profile || "").replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
  if (!scene.profile || !fs.existsSync(f)) return null;
  const c = runSceneChecks(scene, JSON.parse(fs.readFileSync(f, "utf8")), built);
  return { ok: c.ok, passed: c.passed, total: c.total, ms: c.ms, items: c.items };
}
const writeJson = (job: Job, name: string, v: unknown) => { fs.writeFileSync(path.join(job.dir, name), JSON.stringify(v, null, 2) + NL); job.files.push(name); };
const EMPTY_VIEWS = { hero: { pos: [40, 34, 50], look: [0, 0, 0], fov: 38 }, play: { pos: [0, 12, -30], look: [0, 3, 0], fov: 55 }, top: { pos: [0.01, 90, 0.01], look: [0, 0, 0], fov: 38 } };
const viewList = z.array(z.string().max(32)).max(4).optional().describe("그릴 각도 (예: hero, play, edge, top)");

// ---- briefs (M8): kept in the plugin's output folder, briefs/<name>.brief.json (originals are never changed) ----
const BRIEF_DIR = path.join(OUTPUT_DIR, "briefs");
const briefName = (n: string) => String(n || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
const briefPath = (n: string) => path.join(BRIEF_DIR, `${briefName(n)}.brief.json`);
function loadBrief(n: string) { try { return normalizeBrief(JSON.parse(fs.readFileSync(briefPath(n), "utf8"))); } catch { return null; } }
function saveBrief(b: any) { fs.mkdirSync(BRIEF_DIR, { recursive: true }); fs.writeFileSync(briefPath(b.name), JSON.stringify(b, null, 2) + NL); }
const relScene = (f: string) => (inside(f, ROOT) ? path.relative(ROOT, f).split(path.sep).join("/") : f);
function briefCtx(b: any) {
  let sc: any = null;
  try { sc = normalizeScene(JSON.parse(fs.readFileSync(mapOf(b.scene) ? maps.file(mapOf(b.scene)!) : path.resolve(ROOT, b.scene), "utf8"))); } catch {}
  if (!sc) return { sceneExists: false, sceneHash: null, walkParts: 0, checks: null, baked: b.baked };
  const built = buildScene(sc);
  const c = sceneChecks(sc, built);
  return { sceneExists: true, sceneHash: built.hash, walkParts: built.pieces.filter((x: any) => x.role === "walk").length, checks: c && { ok: c.ok, failed: c.items.filter((i: any) => !i.pass && !i.info).map((i: any) => i.label) }, baked: b.baked };
}
// write the brief's guide into the job folder (the agent reads guide.txt)
function briefOut(job: Job, b: any, extra: string[] = []) {
  const r = nextStep(b, briefCtx(b), new Date().toISOString());
  saveBrief(r.brief);
  fs.writeFileSync(path.join(job.dir, "guide.txt"), [...extra, guideText(r.brief.name, r.guide, r.moved)].join(NL) + NL);
  fs.writeFileSync(path.join(job.dir, "brief.json"), JSON.stringify(r.brief, null, 2) + NL);
  job.files.push("guide.txt", "brief.json");
  void job.progress(1, 1, `${r.guide.title}${r.moved.length ? ` (방금 ${r.moved.join(", ")})` : ""}`);
  return r;
}
function briefRecord(name: string | undefined, fn: (b: any) => void) {
  if (!name) return;
  const b = loadBrief(name);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${name} (brief_start로 시작)`);
  fn(b);
  saveBrief(b);
}

const PARTS_GUIDE = [
  "이 목록은 지금 있는 부품입니다. 고정된 목록이 아닙니다.",
  "없는 지형·구조물은 MapSmith의 parts/gen/<이름>.js에 부품 생성기를 쓰고 part_reload로 검사·등록합니다(나무·바위·소품은 assets/gen/). MapSmith 폴더에 쓰는 것이 정상 사용법입니다.",
  "한 맵에서만 쓸 부품은 이름을 ask_<맵 이름>_<부품>.js로 씁니다. 그 맵의 것이 되어 맵을 게임 폴더에 저장하면 같이 복사되고, 다른 맵 목록에는 보이지 않습니다.",
  "처음부터 새 맵을 만들 때는 brief_start → (컨셉 듣기) → 블록아웃 → 사람이 확정 → 다듬기 → 굽기 순서입니다.",
  "검사(scene_check, 부품 검사)는 땅 위를 걷는 게임 기준입니다.",
];
// another map's own shapes (ask_<map>_*) are hidden: each map keeps its own copy
function ownShapesOnly<T>(list: T, map: string | null): T {
  const keep = (d: any) => {
    const f = /\/gen\/(ask_\w+)\.js$/.exec(String(d?.source || ""));
    return !f || (map !== null && f[1].startsWith(`ask_${map}_`));
  };
  if (Array.isArray(list)) return list.filter(keep) as T;
  if (!list || typeof list !== "object") return list;
  return Object.fromEntries(Object.entries(list).filter(([, d]) => keep(d))) as T;
}
const scenePartsShape = { map: z.string().max(80).optional().describe("내 맵(map:<이름>)을 고칠 때: 그 맵 전용 부품(ask_<이름>_)도 같이 보여 줍니다") };
server.registerTool("scene_parts", {
  title: "장면 부품 목록",
  description: "맵 장면에 지금 쓸 수 있는 부품 종류(화구 링, 용암면, 다리, 곶, 바위, 길, 잔디밭 등과 새로 만든 부품)와 값의 뜻·범위를 scene_parts.json으로 씁니다. 없는 부품은 parts/gen에 생성기를 써서 part_reload로 새로 만들 수 있습니다(결과 맨 위 guide). 돈이 들지 않습니다.",
  inputSchema: scenePartsShape,
}, (args, extra) => runJob({ tool: "scene_parts", args, extra: extra as unknown as Extra, paid: false, schema: z.object(scenePartsShape) }, async (job) => {
  await job.progress(0, 1, "부품 목록을 모으는 중입니다");
  const map = args.map ? String(args.map).replace(/^map:/, "") : null;
  const cat: any = partCatalog();
  const out = { guide: PARTS_GUIDE, ...cat, parts: ownShapesOnly(cat.parts, map), generators: ownShapesOnly(cat.generators, map) };
  fs.writeFileSync(path.join(job.dir, "scene_parts.json"), JSON.stringify(out, null, 2) + NL);
  job.files.push("scene_parts.json");
  await job.progress(1, 1, "끝났습니다");
  return { files: ["scene_parts.json"] };
}));

const opItem = z.record(z.any());
const scenePatchShape = { ...sceneSource, ops: z.array(opItem).min(1).max(50).describe("set/move/add/remove/hide/rename/note/view/asset/palette/style/object 연산 목록 (MapSmith docs/DESIGN.md 장면 절). style {style: toon-warm|toon-soft|real|volcanic}은 장면 전체의 보이는 방식(volcanic = 질감·흐르는 용암·빛 번짐). look {values: {exposure, sun, sunEl, sunAz, ambient, ao, bloom, bloomRadius, bloomThreshold, fogColor, fogStart, fogDepth, skyLow, skyMid, skyHigh, lavaHeat, lavaSpeed, lavaCrack, lavaMelt, lavaLight, embers, emberSize, emberHeight: 값 | null}, reset?: 'all'}은 화면 효과(보이는 것만, 맵 모양·굽기는 그대로). object {id, k, pos?: [x, z], yaw?, s?, del?, reset?}은 흩뿌린 나무·바위 하나만 고칩니다"), views: viewList, project: z.string().max(400).optional().describe("기본 맵(map:caldera)을 고칠 때만: 복사본을 저장할 게임 프로젝트의 실제 폴더") };
server.registerTool("scene_patch", {
  title: "장면 고치기",
  description: "장면 파일에 연산(값 바꾸기, 부품 추가·삭제, 옮기기, 숨기기, 결정 기록)을 적용해 새 장면 JSON과 바뀐 내용(changes.json)을 쓰고, 각도를 주면 그림(JPEG)도 만듭니다. file이 map:<이름>이면 그 맵을 바로 바꿔 저장합니다(map_undo로 한 번 되돌림, 기본 맵이면 내 맵에 복사본을 만들고 changes.json의 map에 새 이름). 그 밖의 파일은 원본을 바꾸지 않습니다. 그림에는 Chrome이나 Edge가 필요합니다. 돈이 들지 않습니다.",
  inputSchema: scenePatchShape,
}, (args, extra) => runJob({ tool: "scene_patch", args, extra: extra as unknown as Extra, paid: false, schema: z.object(scenePatchShape) }, async (job) => {
  const scene = await loadScene(args);
  await job.progress(0, 3, "연산을 적용하는 중입니다");
  const r = applyOps(scene, args.ops);
  if (!r.changes.length && r.errors.length) throw new PluginError("bad_input", r.errors.join(" / "));
  let map = args.scene ? null : mapOf(args.file), copiedFrom: string | null = null;
  if (map && await makingNow(map)) throw new PluginError("bad_input", "MapSmith 화면에서 이 맵을 만드는 중입니다. 끝난 뒤에 다시 부릅니다.");
  if (map && map in EXAMPLES) { // examples stay as they are
    copiedFrom = map;
    const own = tryMap(() => maps.own({ ...r.scene, title: cleanTitle(r.scene.title) || EXAMPLES[map as keyof typeof EXAMPLES] }, maps.newName(projectGame(args.project))));
    await loadShapes();
    r.scene = normalizeScene(own.scene); map = r.scene.name;
  }
  if (map && r.changes.length) writeMap(r.scene);
  const built = buildScene(r.scene);
  const name = `${r.scene.name}.scene.json`;
  fs.writeFileSync(path.join(job.dir, name), JSON.stringify(r.scene, null, 2) + NL); job.files.push(name);
  fs.writeFileSync(path.join(job.dir, "changes.json"), JSON.stringify({ ...(map ? { map: `map:${map}`, savedTo: maps.file(map), editor: `${EDITOR}/map/${map}`, copiedFrom } : {}), changes: r.changes, errors: r.errors, warnings: validateScene(r.scene), hash: built.hash, stats: built.stats, checks: sceneChecks(r.scene, built) }, null, 2) + NL); job.files.push("changes.json");
  let shownViews: string[] = [];
  if (args.views?.length) {
    const views = args.views.filter((v) => r.scene.views[v]);
    const shot = await renderSceneViews(ROOT, r.scene, views, job.dir, job.signal, (i, t, m) => job.progress(1 + i / t, 3, m));
    job.files.push(...shot.files);
    shownViews = views;
  }
  briefRecord(args.brief, (b) => { b.scene = map ? `map:${map}` : relScene(path.join(job.dir, name)); for (const v of shownViews) b.shown[v] = built.hash; });
  await job.progress(3, 3, `끝났습니다. 바뀐 것 ${r.changes.length}개, 해시 ${built.hash}`);
  return { files: job.files };
}));

const sceneCheckShape = { ...sceneSource };
server.registerTool("scene_check", {
  title: "맵 모양 검사",
  description: "장면을 게임 프로필(profiles/) 기준으로 재서 checks.json을 씁니다: 걷는 면 경사, 다리 위 둘 나란히, 스폰 자리, 떨어지는 곳 아래 바닥 없음, 삼각형 예산. 프로필이 끝이 막힌 맵(edge.mode blocked)이면 맵 끝이 보이는 것으로 막혔는지(edge_closed)도 잽니다. 참고 값으로 몸이 못 지나가는 좁은 틈(gaps)과 몸 높이에 보이는데 막지 않는 것(uncollided)도 적습니다. 판정이 실패여도 작업은 done이고 결과는 ok 칸에 있습니다. 돈이 들지 않습니다.",
  inputSchema: sceneCheckShape,
}, (args, extra) => runJob({ tool: "scene_check", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sceneCheckShape) }, async (job) => {
  const scene = await loadScene(args);
  await job.progress(0, 2, "장면을 짓는 중입니다");
  const built = buildScene(scene);
  await job.progress(1, 2, "재는 중입니다");
  const c = sceneChecks(scene, built);
  if (!c) throw new PluginError("bad_input", `게임 프로필을 찾지 못했습니다: ${scene.profile || "(장면에 profile 없음)"}`);
  fs.writeFileSync(path.join(job.dir, "checks.json"), JSON.stringify({ scene: scene.name, profile: scene.profile, hash: built.hash, ...c }, null, 2) + NL);
  job.files.push("checks.json");
  await job.progress(2, 2, `끝났습니다. 검사 ${c.passed}/${c.total}`);
  return { files: ["checks.json"] };
}));

const sceneRenderShape = { ...sceneSource, views: viewList };
server.registerTool("scene_render", {
  title: "장면 그리기",
  description: "장면을 각도별로 그려 JPEG로 씁니다 (MapSmith 장면 에디터와 같은 그리기). 각도를 안 주면 장면에 적힌 각도 전부(최대 4개). Chrome이나 Edge가 필요합니다. 돈이 들지 않습니다.",
  inputSchema: sceneRenderShape,
}, (args, extra) => runJob({ tool: "scene_render", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sceneRenderShape) }, async (job) => {
  const scene = await loadScene(args);
  const views = (args.views?.length ? args.views : Object.keys(scene.views)).filter((v) => scene.views[v]).slice(0, 4);
  if (!views.length) throw new PluginError("bad_input", "그릴 각도가 없습니다.");
  await job.progress(0, views.length + 2, "준비하는 중입니다");
  const shot = await renderSceneViews(ROOT, scene, views, job.dir, job.signal, (i, t, m) => job.progress(i, t, m));
  job.files.push(...shot.files);
  briefRecord(args.brief, (b) => { for (const v of views) b.shown[v] = shot.hash; });
  return { files: shot.files };
}));

const sceneBakeShape = { ...sceneSource, worldUV: z.union([z.boolean(), z.record(z.number().positive().max(1000))]).optional().describe("두 번째 UV(TEXCOORD_1)에 월드 좌표 박스 UV를 굽습니다: 면이 향한 축으로 평면을 고르고 tile(텍스처 한 번 반복당 m)로 나눕니다. 상자를 늘려도 무늬 크기가 그대로입니다. true면 재질마다 스타일의 tile(없으면 2 m), { 재질: m, \"*\": m }면 그 값. 없으면 프로필의 bake.worldUV를 따르고, 그것도 없으면 굽지 않습니다(파일이 전과 같음)") };
server.registerTool("scene_bake", {
  title: "맵 굽기",
  description: "장면을 게임에 넣을 맵 파일로 굽습니다: 재질별로 합친 정적 메시 LOD 3단계(map_lod0~2.glb), 같은 나무·바위는 한 번만 두고 위치 목록으로(props.glb + instances.json), 걸어서 닿는 곳만 남긴 콜리전(collision.glb), 상자·원 단순 충돌체(colliders.json, 나무·바위·집 포함), 색 팔레트(palette.png), 자리 표시(markers.json), 전후 수치(bake.json). 빛 굽기는 엔진이 합니다. 돈이 들지 않습니다.",
  inputSchema: sceneBakeShape,
}, (args, extra) => runJob({ tool: "scene_bake", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sceneBakeShape) }, async (job) => {
  const scene = await loadScene(args);
  const f = path.join(ROOT, "profiles", `${String(scene.profile || "").replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
  const profile = scene.profile && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
  await job.progress(0, 2, "굽는 중입니다");
  if (job.signal.aborted) throw new PluginError("cancelled", "취소했습니다.");
  const wu = args.worldUV === true ? profile?.bake?.worldUV || true : args.worldUV ? { tile: args.worldUV } : undefined;
  let r;
  try { r = writeBake(scene, profile, job.dir, wu === undefined ? {} : { worldUV: wu }); } catch (e: any) { if (/worldUV/.test(String(e?.message))) throw new PluginError("bad_input", String(e.message)); throw e; }
  job.files.push(...Object.keys(r.files));
  const C = r.report.collisionMatch;
  briefRecord(args.brief, (b) => { b.baked = { at: new Date().toISOString(), hash: r.report.hash, pass: C.pass, holes: C.holes, maxDevM: C.maxDevM, dir: job.dir }; });
  const map = args.scene ? null : mapOf(args.file);
  if (map && maps.home(map)) fs.cpSync(job.dir, path.join(path.dirname(maps.file(map)), "bake"), { recursive: true, filter: (f) => path.basename(f) !== "result.json" }); // the game's own copy
  await job.progress(2, 2, `끝났습니다. 그리기 호출 ${r.report.before.drawCalls} → ${r.report.after.drawCalls}, 콜리전 ${C.pass ? "통과" : "실패"}`);
  return { files: job.files };
}));

// ---- a map made outside MapSmith (a GLB a game exported): the same checks and simple colliders ----
const glbCheckShape = {
  glb: z.string().max(600).describe("GLB 파일 경로 (전체 경로, 또는 MapSmith 폴더 기준). 압축(meshopt·Draco)하지 않은 GLB, 미터, +Y 위"),
  rules: z.object({
    profile: z.union([z.string().max(48), z.record(z.any())]).optional().describe("게임 프로필 이름(profiles/<이름>.json) 또는 덮어쓸 값 { base, capsule: { radius, halfHeight }, stepHeight, walkableDeg, edge: { mode: 'blocked' | 'fall', step }, gap: { judge } }. 없으면 walker_closed"),
    default: z.enum(["walk", "solid", "dress", "skip"]).optional().describe("규칙에 안 걸린 메시의 역할 (없으면 solid)"),
    rules: z.array(z.object({ node: z.string().max(200).optional(), mesh: z.string().max(200).optional(), material: z.string().max(200).optional(), role: z.enum(["walk", "solid", "dress", "skip"]) })).max(200).optional().describe("이름 무늬(* 사용) → 역할. 먼저 맞는 규칙이 이깁니다. walk 걷는 면, solid 막는 것, dress 꾸밈(안 막음), skip 무시"),
  }).optional().describe("어느 메시가 바닥이고 벽인지. 처음에는 바닥 규칙 하나만 주고, checks.json의 roleTable(메시 이름·재질·받은 역할)을 보고 고칩니다"),
  rulesFile: z.string().max(600).optional().describe("규칙 JSON 파일 경로 (rules 대신)"),
};
server.registerTool("glb_check", {
  title: "바깥 맵(GLB) 검사·충돌체",
  description: "MapSmith로 만들지 않은 맵(게임이 내보낸 GLB)을 읽어 colliders.json(돌린 상자·원 단순 충돌체), checks.json(걷는 면 경사, 몸이 못 지나가는 좁은 틈, 맵 끝이 보이는 것으로 막혔는지, 메시마다 받은 역할), top.png(위에서 본 그림: 바닥·벽·충돌체·좁은 틈·열린 맵 끝)을 씁니다. 원본 GLB는 읽기만 합니다. 판정이 실패여도 작업은 done이고 결과는 checks.json의 ok 칸에 있습니다. 돈이 들지 않습니다.",
  inputSchema: glbCheckShape,
}, (args, extra) => runJob({ tool: "glb_check", args, extra: extra as unknown as Extra, paid: false, schema: z.object(glbCheckShape) }, async (job) => {
  const at = (f: string) => (path.isAbsolute(f) ? f : path.resolve(ROOT, f));
  const glb = at(args.glb);
  if (!/[.]glb$/i.test(glb) || !fs.existsSync(glb)) throw new PluginError("bad_input", `GLB 파일을 찾지 못했습니다: ${args.glb}`);
  let rules: any = args.rules;
  if (!rules && args.rulesFile) { try { rules = JSON.parse(fs.readFileSync(at(args.rulesFile), "utf8")); } catch { throw new PluginError("bad_input", `규칙 파일을 읽지 못했습니다: ${args.rulesFile}`); } }
  if (!rules) throw new PluginError("bad_input", "rules나 rulesFile이 필요합니다. 예: { rules: [{ node: \"*ground*\", role: \"walk\" }] }");
  await job.progress(0, 2, "GLB를 읽고 재는 중입니다");
  let r;
  try { r = checkGlbFile(glb, rules, job.dir); } catch (e: any) { throw new PluginError("bad_input", String(e?.message || e)); }
  job.files.push(...Object.keys(r.files));
  await job.progress(2, 2, `끝났습니다. 검사 ${r.checks.passed}/${r.checks.total}, 충돌체 ${r.checks.colliders.shapes}개`);
  return { files: job.files };
}));

// ---- 내 맵 ----
const projectArg = z.string().max(400).describe("게임 프로젝트의 실제 폴더 전체 경로 (작업용 복사본이 아닌 곳). 그 안의 mapsmith 폴더에만 씁니다");
const folderArg = z.string().max(40).optional().describe("mapsmith 폴더를 게임이 이미 다른 용도로 쓸 때만: 사람이 정한 다른 폴더 이름");
const mapArg = z.string().max(60).describe("map:<이름> (map_list에서 봅니다)");
const mapName = (m: string) => { const n = mapOf(m) ?? mapOf(`map:${m}`); if (!n || !maps.has(n)) throw new PluginError("bad_input", `맵을 찾지 못했습니다: ${m}. map_list로 이름을 봅니다.`); return n; };
const mapInfo = (n: string) => { const s = maps.read(n); return { file: `map:${n}`, title: maps.title(s, n), game: maps.home(n)?.dir ?? null, savedTo: maps.file(n), editor: `${EDITOR}/map/${n}` }; };
const mapListShape = {};
server.registerTool("map_list", {
  title: "내 맵 목록",
  description: "사람이 만든 맵(내 맵)과 기본 맵의 이름, 어느 게임의 맵인지, 에디터 주소를 maps.json으로 씁니다. 사람이 자기 맵을 고쳐 달라고 하면 먼저 이것으로 맵을 찾고, file 값(map:<이름>)을 scene_patch·scene_render·scene_edit·scene_bake에 넘깁니다. 돈이 들지 않습니다.",
  inputSchema: mapListShape,
}, (args, extra) => runJob({ tool: "map_list", args, extra: extra as unknown as Extra, paid: false, schema: z.object(mapListShape) }, async (job) => {
  await job.progress(0, 1, "맵을 찾는 중입니다");
  const list = maps.list();
  writeJson(job, "maps.json", { maps: list.map((m) => ({ ...mapInfo(m.name), example: m.example })), games: maps.games().map(({ name, dir, missing }) => ({ name, dir, missing })) });
  await job.progress(1, 1, `맵 ${list.length}개`);
  return { files: job.files };
}));

const mapNewShape = { title: z.string().min(1).max(60).describe("맵 이름 (사람이 부르는 이름)"), project: projectArg.optional(), folder: folderArg, profile: z.string().max(48).optional().describe("게임 프로필 (profiles/<이름>.json)") };
server.registerTool("map_new", {
  title: "새 맵",
  description: "내 맵에 빈 맵을 만들고 map.json을 씁니다. project를 주면 그 게임 폴더의 mapsmith 안에 저장합니다. 그 뒤 map.json의 file을 scene_patch에 넘겨 짓습니다. 돈이 들지 않습니다.",
  inputSchema: mapNewShape,
}, (args, extra) => runJob({ tool: "map_new", args, extra: extra as unknown as Extra, paid: false, schema: z.object(mapNewShape) }, async (job) => {
  await job.progress(0, 1, "맵을 만드는 중입니다");
  const name = tryMap(() => maps.newName(projectGame(args.project, args.folder)));
  const profile = args.profile && fs.existsSync(path.join(ROOT, "profiles", `${briefName(args.profile)}.json`)) ? briefName(args.profile) : "bonkfire";
  writeMap(normalizeScene({ name, title: cleanTitle(args.title), profile, parts: [], views: EMPTY_VIEWS, notes: [] }));
  writeJson(job, "map.json", mapInfo(name));
  await job.progress(1, 1, `map:${name}`);
  return { files: job.files };
}));

const mapMoveShape = { map: mapArg, project: projectArg, folder: folderArg };
server.registerTool("map_move", {
  title: "맵을 게임 폴더로 옮기기",
  description: "내 맵 하나를 게임 프로젝트의 mapsmith 폴더로 옮기고 map.json에 새 이름을 씁니다(이름이 바뀝니다). 게임에 원래 있던 파일은 건드리지 않습니다. MapSmith 서버(npm start)가 켜져 있어야 합니다. 돈이 들지 않습니다.",
  inputSchema: mapMoveShape,
}, (args, extra) => runJob({ tool: "map_move", args, extra: extra as unknown as Extra, paid: false, schema: z.object(mapMoveShape) }, async (job) => {
  await job.progress(0, 1, "맵을 옮기는 중입니다");
  const name = mapName(args.map), game = projectGame(args.project, args.folder);
  let r: any; // the editor moves it, because it may have the map open
  try { r = await (await fetch(`${EDITOR}/api/maps/move`, { method: "POST", body: JSON.stringify({ name, game }), signal: AbortSignal.timeout(20000) })).json(); } catch { throw new PluginError("bad_input", `MapSmith 서버(${EDITOR})가 꺼져 있습니다. ${START_HELP}`); }
  if (r.error) throw new PluginError("bad_input", r.error);
  writeJson(job, "map.json", mapInfo(r.name));
  await job.progress(1, 1, `map:${r.name}`);
  return { files: job.files };
}));

const mapUndoShape = { map: mapArg };
server.registerTool("map_undo", {
  title: "맵 되돌리기",
  description: "MakerHub에서 내 맵을 마지막으로 고친 것을 되돌립니다. 한 번 더 부르면 다시 고친 상태가 됩니다. 돈이 들지 않습니다.",
  inputSchema: mapUndoShape,
}, (args, extra) => runJob({ tool: "map_undo", args, extra: extra as unknown as Extra, paid: false, schema: z.object(mapUndoShape) }, async (job) => {
  await job.progress(0, 1, "되돌리는 중입니다");
  const name = mapName(args.map);
  if (await makingNow(name)) throw new PluginError("bad_input", "MapSmith 화면에서 이 맵을 만드는 중입니다. 끝난 뒤에 다시 부릅니다.");
  tryMap(() => maps.undo(name));
  writeJson(job, "map.json", mapInfo(name));
  await job.progress(1, 1, "되돌렸습니다");
  return { files: job.files };
}));

// ---- hand editing: open the scene in the MapSmith scene editor (the person drags, turns, deletes; saves back) ----
const sceneEditShape = { file: z.string().max(400).describe("내 맵은 map:<이름>, 그 밖에는 장면 파일 경로 (scenes/... 또는 앞 도구가 쓴 outputs/makerhub/... 파일)"), brief: sceneSource.brief };
server.registerTool("scene_edit", {
  title: "손으로 고치기 (장면 에디터 열기)",
  description: "장면을 MapSmith 장면 에디터에 열고 주소를 edit.txt에 씁니다. 사람이 그 주소를 누르면 MakerHub 화면(휴대폰도)에서 3D로 돌려 보며 부품, 그리고 나무·바위 하나하나를 끌어 옮기고 돌리고 크기를 바꾸고 지울 수 있습니다. 내 맵(map:<이름>)은 그 맵이 그대로 열리고 저절로 저장됩니다. 그 밖의 파일은 결과 폴더에 복사해서 엽니다. 이때는 사람이 [저장]을 누르면 edit.txt의 '고칠 파일'에 써지므로, 다음 도구 호출에는 그 파일을 file로 넘깁니다. 에디터 서버가 꺼져 있으면 켜는 명령을 알려 줍니다. 돈이 들지 않습니다.",
  inputSchema: sceneEditShape,
}, (args, extra) => runJob({ tool: "scene_edit", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sceneEditShape) }, async (job) => {
  const scene = await loadScene(args);
  const map = mapOf(args.file);
  let f = path.resolve(ROOT, args.file);
  if (map) f = maps.file(map);
  else if (!inside(f, OUTPUT_DIR)) { // never edit the original: work on a copy in this job's folder
    const copy = path.join(job.dir, `${scene.name}.scene.json`);
    fs.writeFileSync(copy, JSON.stringify(scene, null, 2) + NL); job.files.push(path.basename(copy)); f = copy;
  }
  if (!map && !inside(f, ROOT)) throw new PluginError("bad_input", "장면 에디터는 MapSmith 폴더 안의 파일만 엽니다. 플러그인 결과 폴더(HUB_OUTPUT_DIR)가 MapSmith 폴더 밖에 있습니다.");
  const rel = map ? `map:${map}` : path.relative(ROOT, f).split(path.sep).join("/"), base = EDITOR;
  await job.progress(0, 1, "장면 에디터에 여는 중입니다");
  let r: any = null;
  try { r = await (await fetch(`${base}/api/scene/open`, { method: "POST", body: JSON.stringify({ file: map ? `scenes/${map}.scene.json` : rel }), signal: AbortSignal.timeout(4000) })).json(); } catch { r = null; }
  const lines: string[] = [`고칠 파일: ${rel}`];
  if (!r || r.error) {
    lines.push(r?.error ? `에디터가 파일을 열지 못했습니다: ${r.error}` : `장면 에디터 서버(${base})가 꺼져 있습니다.`,
      START_HELP,
      "켜진 뒤 scene_edit를 다시 부릅니다.");
  } else {
    lines.push(`에디터 주소: ${r.url}`,
      "이 주소를 사람에게 그대로 보여 줍니다. MakerHub에서 누르면 화면 가운데에 열립니다(휴대폰은 PC 터미널에서 서버를 켠 경우).",
      "에디터에서 할 수 있는 것: 끌어서 돌려 보기 · 부품을 누르고 화살표로 옮기기 · [돌리기]로 돌리기 · 나무·바위 하나를 눌러 옮기기·돌림·크기·지우기 · [되돌리기].",
      map ? "고친 것은 저절로 저장됩니다. 다음 도구에도 같은 file을 넘깁니다." : "사람이 [저장]을 누르면 위 '고칠 파일'에 써집니다. 그 뒤 scene_patch·scene_render·scene_bake에 이 파일을 file로 넘기면 손으로 고친 것이 들어 있습니다(부품의 edits).");
  }
  briefRecord(args.brief, (b) => { b.scene = rel; });
  fs.writeFileSync(path.join(job.dir, "edit.txt"), lines.join(NL) + NL); job.files.push("edit.txt");
  await job.progress(1, 1, r && !r.error ? "에디터에 열었습니다" : "에디터 서버가 꺼져 있습니다");
  return { files: job.files };
}));

// ---- agent-written parts (M10) ----
const partReloadShape = {};
server.registerTool("part_reload", {
  title: "새 부품 다시 읽기",
  description: "지금 부품으로 만들 수 없는 지형·구조물을 새 부품으로 추가합니다. MapSmith 폴더의 parts/gen/<이름>.js에 부품 생성기를 쓴 뒤 부르면 다시 읽어 검사하고 통과한 것만 부품 목록에 넣습니다(결과 parts.json, 거절되면 이유를 고쳐 다시 부릅니다). MapSmith 폴더에 쓰는 것이 정상 사용법입니다. 한 맵에서만 쓸 부품은 ask_<맵 이름>_<부품>.js로 쓰면 그 맵과 함께 게임 폴더로 복사됩니다. 규칙은 MapSmith docs/DESIGN.md '에이전트가 쓰는 부품'과 예시 parts/gen/steppingStones.js. 검사는 땅 위를 걷는 게임 기준입니다(삼각형 60,000개, 크기 400m 이하, 걷는 면은 위를 봄). 돈이 들지 않습니다.",
  inputSchema: partReloadShape,
}, (args, extra) => runJob({ tool: "part_reload", args, extra: extra as unknown as Extra, paid: false, schema: z.object(partReloadShape) }, async (job) => {
  await job.progress(0, 1, "부품 생성기를 검사하는 중입니다");
  const report = await loadUserParts(ROOT);
  await fetch(`${EDITOR}/api/parts/reload`, { method: "POST", body: "{}", signal: AbortSignal.timeout(20000) }).catch(() => {}); // an open editor learns the new shapes too
  fs.writeFileSync(path.join(job.dir, "parts.json"), JSON.stringify({ parts: userParts(), report }, null, 2) + NL);
  job.files.push("parts.json");
  await job.progress(1, 1, `등록 ${report.filter((r: any) => r.ok).length} · 거절 ${report.filter((r: any) => !r.ok).length}`);
  return { files: job.files };
}));

// ---- reference images (M9) ----
const refSource = { ref: z.string().max(16).optional().describe("브리프의 참고 이미지 id (ref1…), brief와 같이"), image: z.string().max(400).optional().describe("또는 이미지 파일 경로"), kind: z.enum(["perspective", "topdown"]).optional() };
function pickRef(args: any) {
  if (args.ref) {
    const b = args.brief ? loadBrief(args.brief) : null;
    const r = b?.refs.find((x: any) => x.id === args.ref);
    if (!r) throw new PluginError("bad_input", `브리프에 없는 참고 이미지입니다: ${args.ref} (brief 이름도 같이 넘깁니다)`);
    return r;
  }
  if (args.image) return { file: args.image, kind: args.kind === "topdown" ? "topdown" : "perspective" };
  throw new PluginError("bad_input", "ref(브리프의 참고 이미지)나 image 경로가 필요합니다.");
}
// the scene for ref tools: file/scene, or the brief's current scene
async function refScene(args: any) {
  if (args.file || args.scene) return loadScene(args);
  const b = args.brief ? loadBrief(args.brief) : null;
  if (b) return loadScene({ file: b.scene });
  throw new PluginError("bad_input", "장면(file이나 scene) 또는 brief가 필요합니다.");
}
const savePngs = (job: Job, images: Record<string, Buffer>) => { for (const [k, v] of Object.entries(images)) { fs.writeFileSync(path.join(job.dir, k), v); job.files.push(k); } };
async function wrapErr<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e: any) { throw e instanceof PluginError ? e : new PluginError("bad_input", String(e?.message || e)); } }

const refAddShape = { brief: z.string().max(48), image: z.string().max(400).describe("참고 이미지 파일 (PNG·JPG·WebP·GIF·BMP)"), kind: z.enum(["perspective", "topdown"]).describe("perspective: 원근 그림(컨셉 아트·스크린샷), topdown: 위에서 본 스케치"), note: z.string().max(300).optional() };
server.registerTool("ref_add", {
  title: "참고 이미지 넣기",
  description: "사람이 준 참고 이미지를 브리프에 넣습니다(플러그인 결과 폴더 briefs/refs/에 복사). 넣은 뒤 이미지를 직접 보고 brief_answer의 sheet로 컨셉 시트를 채웁니다. 돈이 들지 않습니다.",
  inputSchema: refAddShape,
}, (args, extra) => runJob({ tool: "ref_add", args, extra: extra as unknown as Extra, paid: false, schema: z.object(refAddShape) }, async (job) => {
  await job.progress(0, 1, "이미지를 읽는 중입니다");
  const b = loadBrief(args.brief);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${args.brief}`);
  const r = await wrapErr(() => addRef(ROOT, b.name, args.image, args.kind, path.join(BRIEF_DIR, "refs")));
  const a = applyAnswer(b, { refs: [{ file: r.file, kind: r.kind, note: args.note }] }, new Date().toISOString());
  saveBrief(a.brief);
  const added = a.brief.refs.find((x: any) => x.file === r.file);
  writeJson(job, "ref.json", { ref: added, size: [r.w, r.h] });
  await job.progress(1, 1, `${added.id}: ${r.w}×${r.h}`);
  return { files: job.files };
}));

const refPaletteShape = { ...sceneSource, ...refSource, view: z.string().max(32).optional().describe("참고 그림과 같은 쪽을 보는 각도 (기본 hero)"), k: z.number().int().min(2).max(10).optional() };
server.registerTool("ref_palette", {
  title: "참고 이미지 색",
  description: "참고 이미지의 주요 색(palette.png)과, 장면을 그 각도에서 그렸을 때 재질마다 그려진 색을 참고 색에 맞추려면 바꿀 바탕색을 palette.json으로 씁니다. 쓰려면 사람과 고른 뒤 scene_patch {op:'palette', colors:{재질:'#색'}}. Chrome이나 Edge가 필요합니다. 돈이 들지 않습니다.",
  inputSchema: refPaletteShape,
}, (args, extra) => runJob({ tool: "ref_palette", args, extra: extra as unknown as Extra, paid: false, schema: z.object(refPaletteShape) }, async (job) => {
  await job.progress(0, 2, "장면을 그려 재질 색을 재는 중입니다");
  const scene = await refScene(args), rf = pickRef(args), view = args.view || "hero";
  const stats = scene.views[view] ? await materialStats(await materialShots(ROOT, scene, view, job.signal)) : null;
  await job.progress(1, 2, "참고 색을 뽑는 중입니다");
  const r = await wrapErr(() => refPalette(ROOT, rf.file, scene, args.k || 6, stats));
  writeJson(job, "palette.json", { ...r.info, view: stats ? view : null });
  savePngs(job, r.images);
  await job.progress(2, 2, "끝났습니다");
  return { files: job.files };
}));

const refLayoutShape = { ...sceneSource, ...refSource, sizeM: z.number().min(5).max(2000).describe("스케치 너비(미터)"), treeGen: z.string().max(40).optional(), rockGen: z.string().max(40).optional() };
server.registerTool("ref_layout", {
  title: "스케치 읽기",
  description: "위에서 본 스케치(범례 색: 용암 #ff5a1f, 안쪽 경사 #8c3a2a, 림 #d2b48c, 다리 #ffd400, 곶 #8b5a2b, 나무 점 #2f8f4e, 바위 점 #7f7f7f, 스폰 #2a7fff; 흰색·검은색은 바탕; 위가 북)를 읽어 잰 값과 제안 ops를 layout.json으로 씁니다. ops를 사람과 확인하고 scene_patch로 넣습니다. 돈이 들지 않습니다.",
  inputSchema: refLayoutShape,
}, (args, extra) => runJob({ tool: "ref_layout", args, extra: extra as unknown as Extra, paid: false, schema: z.object(refLayoutShape) }, async (job) => {
  await job.progress(0, 1, "스케치를 읽는 중입니다");
  let scene: any = null; try { scene = await refScene(args); } catch {}
  const rf = pickRef(args);
  const r = await wrapErr(() => refLayout(ROOT, rf.file, scene, args.sizeM, { ...(args.treeGen ? { treeGen: args.treeGen } : {}), ...(args.rockGen ? { rockGen: args.rockGen } : {}) }));
  writeJson(job, "layout.json", r.info);
  await job.progress(1, 1, `제안 ops ${r.info.ops.length}개`);
  return { files: job.files };
}));

const refCompareShape = { ...sceneSource, ...refSource, view: z.string().max(32).optional(), sizeM: z.number().min(5).max(2000).optional() };
server.registerTool("ref_compare", {
  title: "참고 이미지와 비교",
  description: "참고 이미지와 지금 장면을 나란히 그린 compare.png와 숫자(원근 그림: 색 거리 ΔE, 스케치: 영역마다 겹친 비율·점 개수)를 compare.json으로 씁니다. brief를 주면 비교한 것이 브리프에 기록됩니다. Chrome이나 Edge가 필요합니다. 돈이 들지 않습니다.",
  inputSchema: refCompareShape,
}, (args, extra) => runJob({ tool: "ref_compare", args, extra: extra as unknown as Extra, paid: false, schema: z.object(refCompareShape) }, async (job) => {
  await job.progress(0, 2, "비교하는 중입니다");
  const scene = await refScene(args), rf = pickRef(args);
  const render = (sc: any, v: string, size: { w: number; h: number }) => renderOne(ROOT, sc, v, size, job.signal);
  const r = await wrapErr(() => refCompare(ROOT, rf.file, args.kind || rf.kind, scene, { view: args.view || "hero", sizeM: args.sizeM || 100, render }));
  writeJson(job, "compare.json", r.info);
  savePngs(job, r.images);
  if (args.brief) { const h = buildScene(scene).hash; briefRecord(args.brief, (b) => { b.compared = { ...(b.compared || {}), [h]: { ref: rf.id || rf.file, at: new Date().toISOString(), ...(r.info.overlap ? { overlap: r.info.overlap } : { paletteDistance: r.info.paletteDistance }) } }; }); }
  await job.progress(2, 2, "끝났습니다");
  return { files: job.files };
}));

const sceneSketchShape = { ...sceneSource, sizeM: z.number().min(5).max(2000).optional() };
server.registerTool("scene_sketch", {
  title: "장면 위에서 본 스케치",
  description: "장면을 위에서 본 스케치(ref_layout과 같은 범례 색, 위가 북)로 sketch.png에 그립니다. 사람이 스케치를 그릴 때 본보기로 씁니다. 돈이 들지 않습니다.",
  inputSchema: sceneSketchShape,
}, (args, extra) => runJob({ tool: "scene_sketch", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sceneSketchShape) }, async (job) => {
  await job.progress(0, 1, "그리는 중입니다");
  const scene = await refScene(args);
  const r = sceneSketch(scene, args.sizeM || 100);
  fs.writeFileSync(path.join(job.dir, "sketch.png"), r.png); job.files.push("sketch.png");
  writeJson(job, "legend.json", { sizeM: args.sizeM || 100, up: "북(-Z)", legend: r.legend });
  await job.progress(1, 1, "끝났습니다");
  return { files: job.files };
}));

// ---- brief tools ----
const nameArg = z.string().max(48).describe("브리프(맵) 이름, 영문·숫자·_·-");
const textList = z.array(z.union([z.string().max(500), z.object({ text: z.string().max(500), why: z.string().max(500).optional() })])).max(20).optional();
const briefStartShape = { name: nameArg, profile: z.string().max(48).optional().describe("게임 프로필 (profiles/<이름>.json, 예: bonkfire)"), from: z.string().max(400).optional().describe("이어서 다듬을 맵 map:<이름> 또는 장면 파일. 새 맵은 먼저 map_new로 만들고 그 이름을 줍니다 (없으면 결과 폴더의 빈 장면)") };
server.registerTool("brief_start", {
  title: "맵 만들기 시작 (브리프)",
  description: "사람과 새 맵을 만들기 시작하거나 이어서 엽니다. 단계: ① 컨셉 듣기 → ② 블록아웃(부품으로 짓고 그림 보여 주기) → 확정 A(사람 말) → ③ 다듬기(검사 통과) → 확정 B(사람 말) → ④ 굽기. guide.txt에 지금 할 일과 물어볼 것이 있습니다. 이후 scene_patch·scene_render·scene_bake에 brief 이름을 같이 넘기면 진행이 기록됩니다. 돈이 들지 않습니다.",
  inputSchema: briefStartShape,
}, (args, extra) => runJob({ tool: "brief_start", args, extra: extra as unknown as Extra, paid: false, schema: z.object(briefStartShape) }, async (job) => {
  await job.progress(0, 1, "브리프를 읽는 중입니다");
  const name = briefName(args.name);
  if (!name) throw new PluginError("bad_input", "name이 필요합니다.");
  let b = loadBrief(name);
  const resumed = !!b;
  if (!b) {
    const prof = args.profile && fs.existsSync(path.join(ROOT, "profiles", `${briefName(args.profile)}.json`)) ? briefName(args.profile) : null;
    let sceneFile: string;
    if (args.from) { await loadScene({ file: args.from }); sceneFile = args.from; }
    else {
      const sc = normalizeScene({ name, profile: prof, parts: [], views: EMPTY_VIEWS, notes: [] });
      fs.writeFileSync(path.join(job.dir, `${name}.scene.json`), JSON.stringify(sc, null, 2) + NL);
      job.files.push(`${name}.scene.json`);
      sceneFile = relScene(path.join(job.dir, `${name}.scene.json`));
    }
    b = newBrief({ name, profile: prof, scene: sceneFile });
    b.history.push({ at: new Date().toISOString(), to: "concept", by: "start" });
  }
  const profiles = fs.readdirSync(path.join(ROOT, "profiles")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/[.]json$/, ""));
  briefOut(job, b, [resumed ? "이어서 엽니다." : "새 브리프를 만들었습니다.", `지금 장면 파일: ${b.scene} (scene_patch의 file로 넘깁니다)`, `게임 프로필 목록: ${profiles.join(", ")}`]);
  return { files: job.files };
}));

const briefNextShape = { name: nameArg };
server.registerTool("brief_next", {
  title: "브리프 다음 할 일",
  description: "지금 단계, 할 일, 사람에게 물어볼 것, 확정 조건을 guide.txt로 씁니다. 사람 말 한 번마다, 도구를 쓴 뒤에 다시 봅니다. 확정이 필요 없는 단계는 조건이 되면 저절로 넘어갑니다. 돈이 들지 않습니다.",
  inputSchema: briefNextShape,
}, (args, extra) => runJob({ tool: "brief_next", args, extra: extra as unknown as Extra, paid: false, schema: z.object(briefNextShape) }, async (job) => {
  await job.progress(0, 1, "브리프를 읽는 중입니다");
  const b = loadBrief(args.name);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${args.name}`);
  const r = briefOut(job, b, [`지금 장면 파일: ${b.scene}`]);
  return { files: job.files };
}));

const briefAnswerShape = { name: nameArg, answers: z.record(z.string().max(2000)).optional().describe("질문 칸 → 사람 답 (game, place, play, structures, avoid, style, scale, logic, refs)"), decisions: textList, rejected: textList, refs: z.array(z.object({ file: z.string().max(300), kind: z.enum(["perspective", "topdown"]).optional(), note: z.string().max(300).optional() })).max(8).optional(), profile: z.string().max(48).optional(), sheet: z.object({ elements: z.array(z.object({ what: z.string().max(120), part: z.string().max(40).optional(), where: z.string().max(200).optional(), size: z.string().max(120).optional(), note: z.string().max(200).optional() })).max(40).optional(), layout: z.string().max(800).optional(), scale: z.string().max(800).optional(), mood: z.string().max(800).optional(), colours: z.string().max(800).optional(), fromRefs: z.string().max(800).optional() }).optional().describe("컨셉 시트: 참고 이미지에서 읽은 요소·배치·크기·분위기·색") };
server.registerTool("brief_answer", {
  title: "브리프에 답 적기",
  description: "사람이 한 답, 정한 것(이유), 버린 안, 참고 이미지, 게임 프로필을 브리프에 적고 guide.txt를 씁니다. 사람이 말한 것만 적습니다. 돈이 들지 않습니다.",
  inputSchema: briefAnswerShape,
}, (args, extra) => runJob({ tool: "brief_answer", args, extra: extra as unknown as Extra, paid: false, schema: z.object(briefAnswerShape) }, async (job) => {
  await job.progress(0, 1, "브리프를 읽는 중입니다");
  const b = loadBrief(args.name);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${args.name}`);
  const r = applyAnswer(b, args, new Date().toISOString());
  if (args.profile) {
    if (!fs.existsSync(path.join(ROOT, "profiles", `${briefName(args.profile)}.json`))) throw new PluginError("bad_input", `게임 프로필이 없습니다: ${args.profile}`);
    r.brief.profile = briefName(args.profile);
    r.changes.push(`게임 프로필 ${r.brief.profile} (장면에도 넣으려면 scene_patch에 이 프로필이 있는 장면을 씁니다)`);
    // the brief's scene gets the profile too, written as a new file in this job folder
    try {
      const sc = await loadScene({ file: r.brief.scene }), map = mapOf(r.brief.scene);
      if (sc.profile !== r.brief.profile && map) writeMap({ ...sc, profile: r.brief.profile });
      else if (sc.profile !== r.brief.profile) { const f = path.join(job.dir, `${sc.name}.scene.json`); fs.writeFileSync(f, JSON.stringify(normalizeScene({ ...sc, profile: r.brief.profile }), null, 2) + NL); job.files.push(`${sc.name}.scene.json`); r.brief.scene = relScene(f); }
    } catch {}
  }
  briefOut(job, r.brief, [`적었습니다: ${r.changes.join(" · ") || "없음"}`, ...r.warnings, `지금 장면 파일: ${r.brief.scene}`]);
  return { files: job.files };
}));

const briefConfirmShape = { name: nameArg, gate: z.enum(["concept", "bake"]), quote: z.string().max(500).describe("사람이 한 말 그대로") };
server.registerTool("brief_confirm", {
  title: "브리프 큰 단계 확정",
  description: "concept(블록아웃 → 다듬기) 또는 bake(다듬기 → 굽기)를 확정합니다. 사람이 그림을 보고 직접 확정한 말을 quote에 그대로 넣습니다. 조건(지금 장면 그림을 보여 줌, 검사 통과)이 안 되면 bad_input으로 거절합니다. 에이전트가 스스로 확정하지 않습니다. 돈이 들지 않습니다.",
  inputSchema: briefConfirmShape,
}, (args, extra) => runJob({ tool: "brief_confirm", args, extra: extra as unknown as Extra, paid: false, schema: z.object(briefConfirmShape) }, async (job) => {
  await job.progress(0, 1, "브리프를 읽는 중입니다");
  const b = loadBrief(args.name);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${args.name}`);
  const r = confirmGate(b, briefCtx(b), args, new Date().toISOString());
  if (!r.ok) throw new PluginError("bad_input", r.error!);
  briefOut(job, r.brief, [r.message!]);
  return { files: job.files };
}));

const briefReopenShape = { name: nameArg, reason: z.string().max(300).optional() };
server.registerTool("brief_reopen", {
  title: "브리프 다시 다듬기",
  description: "굽기 뒤나 콜리전 실패 뒤 ③ 다듬기로 돌아갑니다. 다시 구우려면 확정 B가 또 필요합니다. 돈이 들지 않습니다.",
  inputSchema: briefReopenShape,
}, (args, extra) => runJob({ tool: "brief_reopen", args, extra: extra as unknown as Extra, paid: false, schema: z.object(briefReopenShape) }, async (job) => {
  await job.progress(0, 1, "브리프를 읽는 중입니다");
  const b = loadBrief(args.name);
  if (!b) throw new PluginError("bad_input", `브리프가 없습니다: ${args.name}`);
  const r = reopen(b, args.reason, new Date().toISOString());
  if (!r.ok) throw new PluginError("bad_input", r.error!);
  briefOut(job, r.brief, [r.message!]);
  return { files: job.files };
}));

await server.connect(new StdioServerTransport());
process.stdin.on("close", () => { closeDecoder().finally(() => process.exit(0)); });
log(`MapSmith plugin ready (hub mode: ${HUB_MODE}, outputs: ${OUTPUT_DIR})`);
