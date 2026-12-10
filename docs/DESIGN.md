> **2026-11-30 방향 전환.** 아래는 첫 판(시드로 들판을 통째로 생성) 설계입니다. 새 방향(대화로 베이크할 맵을 만드는 도구)과 단계는 [`PLAN.md`](PLAN.md)와 [`../PROMPT.md`](../PROMPT.md)의 "방향 전환"을 봅니다. 장면 설명서·부품 설계는 아래 "장면 (M1)" 절에 있습니다.

# MapSmith 설계

## 큰 그림

```
맵 설정 JSON (시드 + 값)  ──>  src/core/generate.js (확정적 생성, DOM 없음)
                                   │
          ┌────────────────────────┼─────────────────────────┐
          ▼                        ▼                         ▼
   웹 에디터 (Three.js)      src/check/checks.js        src/export/ (Node)
   왼쪽: 노이즈만             걸을 수 있는 비율 등         하이트맵 16bit PNG
   오른쪽: 완성               판정 + 잰 값                 스플랫맵 PNG, 배치 JSON, GLB
          ▲                                                  │
   server/server.mjs  <── server/mcp.mjs (Claude Code)       ▼
   (상태 보관, SSE로 화면에 알림)                       adapters/unreal (UE 5.4)
                         makerhub/server.ts (포트 없는 stdio 플러그인)
```

- `src/core/`, `src/check/`, `src/render/topdown.js`는 순수 JS입니다. 브라우저(웹 워커)와 Node가 같은 코드를 씁니다.
- `Math.random()`, `Date.now()`는 core에서 쓰지 않습니다. 난수는 시드에서 만든 `rng.js`만 씁니다.
- 삼각함수도 core 생성 단계에서는 쓰지 않습니다(엔진마다 마지막 자리가 다를 수 있어서). 노이즈는 해시 기울기와 다항식 보간만 씁니다. 회전값(yaw)은 숫자로만 저장합니다.

## 맵 설정 (spec, `FORMAT_VERSION` 1)

`src/core/spec.js`가 기본값, 범위, 프리셋을 가집니다. 범위 밖 값은 잘라 냅니다.

| 묶음 | 값 | 뜻 |
| --- | --- | --- |
| 기본 | `seed`, `res` (127 / 253 / 505), `cell` (m) | 격자 꼭짓점 수와 칸 크기. res는 언리얼 랜드스케이프가 받는 크기(63×n+1)입니다. |
| 지형 | `height`, `scale`, `octaves`, `warp`, `basin`, `rim`, `plateau` | 최대 높이(m), 노이즈 크기, 휘어짐, 가운데 들판 깊이, 가장자리 산 높이, 계단 지형 |
| 침식 | `erosion.droplets`, `erosion.strength`, `thermal` | 물방울 침식 횟수(칸당), 깎는 양, 무너짐 다듬기 |
| 물 | `water`, `river` | 호수 수면 높이(0~1 비율), 강 넣기 |
| 장소 | `pois` | 마을(시작점), 탑, 동굴, 호숫가, 야영지 개수 |
| 길 | `road.width`, `road.maxGrade` | 길 폭(m), 길을 낼 때 허용하는 경사 |
| 배치 | `forest`, `trees`, `rocks` | 숲 덮는 비율, 나무 간격, 바위 양 |
| 예산 | `budget.instances`, `budget.tris` | 검사기가 쓰는 한도 |

## 생성 순서 (`generate.js`)

1. **기본 지형**: 도메인 워프 fBm + 산등성이 노이즈. 가운데는 낮고 완만하게, 가장자리는 높게(둘러싸인 들판). `plateau`가 있으면 높은 곳을 부드러운 계단으로 만듭니다. → 이것이 화면 왼쪽 "전"입니다.
2. **물방울 침식**: 칸 수 × `droplets`개의 물방울을 시드 순서대로 굴립니다. 관성, 운반량, 퇴적, 증발이 있는 일반적인 방식입니다.
3. **무너짐 다듬기**: 너무 가파른 칸에서 흙을 조금씩 내립니다.
4. **강**: 가장자리 높은 곳에서 가장 낮은 곳까지 내리막을 따라 A*로 물길을 찾고 깎습니다.
5. **장소**: 마을은 가운데 근처 평평한 곳, 탑은 들판 안 언덕 꼭대기, 동굴은 산기슭, 호숫가는 수면 바로 위, 야영지는 남은 평지. 각 자리를 둥글게 평평하게 만듭니다.
6. **길**: 마을에서 각 장소까지 A*(경사 제곱에 비례한 비용, 물과 급경사 금지). 경로를 다듬고 높이를 이어지게 깎아 길을 냅니다.
7. **물 마스크**: 수면 아래 칸과 강 칸.
8. **스플랫맵**: R 풀, G 바위(경사), B 길(길·장소까지 거리), A 모래(물가). 합은 255.
9. **풀·꽃** (`detail.js`): 풀 스플랫 × (1 − 숲 그늘) × 노이즈로 밀도, 꽃은 숲 밖 노이즈 무늬. 길에서 폭/2 + 0.6 m + 한 칸, 물·급경사 제외. `detail.spacing` m 지터 격자에서 칸마다 hash로 한 번 뽑음.
10. **배치**: 지터 격자 + 숲 마스크 노이즈. 길·장소·물에서 떨어진 곳에만 나무, 비탈에 바위. 각 인스턴스는 `{type, x, y, z, yaw, s}` (m, 맵 가운데가 원점, X 동쪽, Y 북쪽, Z 위).

## 검사 (`src/check/checks.js`)

각 항목은 `{ id, label, value, limit, pass, unit }`입니다. 값은 실제로 잰 것입니다.

| id | 뜻 | 기본 한도 |
| --- | --- | --- |
| `walkable` | 물이 아닌 땅 중 경사 35° 이하 비율 | ≥ 60% |
| `reach` | 시작점(마을)에서 걸어서 닿는 장소 수 (경사 35° 이하, 물 제외) | 전부 |
| `road_grade` | 길 위 최대 경사 | ≤ 12° |
| `poi_flat` | 장소 자리 최대 경사 | ≤ 6° |
| `road_clear` | 길 폭 안에 있는 나무·바위 | 0개 |
| `enclosed` | 맵 가장자리 중 걸어서 못 나가는 비율 | ≥ 90% |
| `water_ratio` | 물 비율 | 1% ~ 30% |
| `instances` | 나무·바위 수 | ≤ 예산 |
| `detail` | 풀·꽃 수, 길 폭 안·물 위에 난 수 | ≤ 예산, 0개 |
| `tris` | 내보낼 지형 + 소품 삼각형 수 | ≤ 예산 |

## 내보내기 (`src/export/`, Node)

| 파일 | 형식 |
| --- | --- |
| `heightmap.png` | 16bit 회색. 0 = 0 m, 65535 = `hMax` m (가장 높은 곳을 올림한 값, `map.json`의 `heightRange_m`) |
| `heightmap_rg.png` | 같은 높이를 8bit RGBA로 (R = 위 바이트, G = 아래 바이트). 언리얼 어댑터가 씁니다 |
| `splat.png` | 8bit RGBA (풀, 바위, 길, 모래) |
| `placement.json` | 인스턴스 목록과 장소, 길 꼭짓점 |
| `terrain.glb` | 지형 메시(꼭짓점 색) + 소품 메시. glTF 좌표(Y 위, m). 지형은 삼각형 예산에 맞춰 1·2·4칸 간격 |
| `props.glb` | 지형 없이 소품·장소 메시만, 제자리에 구움 (엔진이 자기 지형을 쓸 때) |
| `prop_kit.glb` | 소품 종류별 메시 4개(`SM_MS_pine` 등), 원점 기준, 부품마다 프리미티브 하나. `placement.json`과 함께 엔진이 인스턴스로 배치 |
| `detail_density.png` | 8bit RGBA, R 풀 G 꽃 밀도 (엔진 풀 시스템용) |
| `detail.bin` | float32 LE 레코드 [x, y, z, yaw, scale, type(0 풀 1 꽃)], 형식은 map.json `detail` |
| `pois.glb` | 장소 메시만, 제자리에 구움 |
| `map.json` | 설정, 크기, 언리얼 값(Z 스케일, 위치), 해시, 검사 결과 |
| `preview.png` | 위에서 본 그림 (`src/render/topdown.js`) |

언리얼 Z 스케일: 랜드스케이프는 16bit 값 1당 `ZScale/128` cm입니다. 0~65535를 0~`hMax` m에 맞추려면 `ZScale = hMax × 100 × 128 / 65535`, 위치 Z는 `hMax × 50 × 65536/65535` cm입니다.

가장자리 절벽(`edgeWall`)은 침식 뒤에 더하고, 높이를 자르지 않습니다(자르면 산꼭대기가 평평한 길이 되어 맵 밖으로 걸어 나갈 수 있었습니다). 그래서 실제 최고 높이는 `terrain.height`보다 높을 수 있고, 내보내기는 실제 최고 높이를 씁니다. 절벽은 둥근 거리 대신 가장자리까지의 직선 거리로 만듭니다(둥근 거리는 벽을 따라 천천히 오르는 길을 만들었습니다).

## 에디터 연결

- `server/server.mjs`: 정적 파일, `/api/spec`(읽기·쓰기), `/api/check`, `/api/export`, `/api/render.png`, `/api/events`(SSE), `/api/snapshot`(에디터 화면 캡처).
- 에디터가 값을 바꾸면 서버에 올립니다. MCP가 값을 바꾸면 서버가 SSE로 에디터에 알려 화면이 바로 바뀝니다.
- `server/mcp.mjs`(stdio): `map_get`, `map_set`, `map_patch`, `map_check`, `map_render`, `map_view`, `map_export`, `map_presets`.

## MakerHub 플러그인

- `makerhub-plugin.json` + `makerhub/server.ts`(stdio, 포트 없음). `makerhub/hub.ts`는 MakerHub 시작 틀을 그대로 복사한 것이라 고치지 않습니다.
- 생성은 워커 스레드에서 돌려 취소하면 워커를 끝냅니다.

## 언리얼 어댑터 (`adapters/unreal/`)

```
push.mjs ──(PromptEditor MCP, HTTP 18765)──> new_level, create_landscape (평평한 틀, 편집 레이어 끔, 4개 레이어 재질)
   │
   └─(파일) <프로젝트>/Saved/MapSmith/jobs/<id>.job.json ──> ue_listener.py (에디터 안 Python, 매 틱 확인)
         heightmap_rg.png, splat.png → 텍스처(무압축, 최근접) → 복사·채널 분리 머티리얼 → RGBA8 렌더 타깃
         → LandscapeImportHeightmapFromRenderTarget(RG) / LandscapeImportWeightmapFromRenderTarget(레이어별)
         pois.glb → 장소 정적 메시, prop_kit.glb → 종류별 메시 → 종류마다 HISM 컴포넌트 + AddInstances
         호수 평면, 조명(해·하늘·스카이라이트·안개)
         <id>.result.json (단계별 시간, 랜드스케이프 경계)
   └─ 카메라마다 'shot' 작업: SceneCapture2D → 렌더 타깃 → PNG
```

- 에디터가 꺼져 있으면 `-EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities -ExecCmds=py <ue_listener.py>`로 엽니다. 프로젝트 파일은 바꾸지 않습니다.
- 렌더 타깃을 그린 뒤 정해 둔 25개 픽셀을 다시 읽어 원본 값과 같을 때만 가져옵니다(셰이더가 아직 컴파일 중이면 기다림). RGBA32F 렌더 타깃은 이 PC에서 값을 다시 읽을 수 없어 8bit 두 채널(R 위 바이트, G 아래 바이트)을 씁니다. 엔진의 가져오기 함수가 RGBA8에서 `(R << 8) | G`를 그대로 읽으므로 손실이 없습니다.
- 확인: 랜드스케이프 경계의 Z 최소·최대와 너비를 원본 하이트맵에서 계산한 값과 비교합니다.
- 리스너는 파일이 바뀌면 할 일이 없을 때 스스로 다시 읽습니다. 에셋 가져오기가 에디터 틱을 돌리므로 틱 안에서 다시 들어오지 않게 막습니다.
- 스크린샷: 뒤에 있는 에디터는 뷰포트를 거의 다시 그리지 않아 고해상도 스크린샷이 작업이 끝난 뒤에야 찍혔습니다. 그래서 SceneCapture2D로 바로 그려 PNG로 내보냅니다.
- HISM: UE 5.4 Python에는 `AddComponentByClass`가 없어서 `SubobjectDataSubsystem.add_new_subobject`로 배치된 액터에 컴포넌트를 붙입니다. 인스턴스 변환은 (x×100, −y×100, z×100) cm, yaw 그대로, 균등 스케일 s입니다.
- 스크린샷 작업은 64개 픽셀이 5초 동안 바뀌지 않을 때 PNG를 씁니다(인스턴스용 셰이더가 컴파일되는 동안 나무가 검게 나옴).
- 좌표: 맵 (X 동, Y 북, Z 위, m) → 언리얼 (x×100, −y×100, z×100) cm. 하이트맵 첫 줄이 북쪽이고 언리얼 Y 최소입니다.

## 장면 (M1)

```
scenes/<이름>.scene.json ──> src/scene/scene.js buildScene (순수 JS, Node·브라우저 같음)
                                │  부품: src/scene/parts.js (메시 데이터만 만듦)
                                │  도형: src/scene/geom.js (상자·원기둥·원뿔·블롭·회전체·원판·토러스, 4x4 행렬)
                                ▼
                     pieces [{ partId, mat, role, outline, pos, col }] + markers + stats + hash
                                │
                 src/scene/view.js (three.js, 스타일대로 그리기) ← src/scene/style.js
                                │
          /scene 에디터 (src/editor/scene.js)   tools/scene-render.mjs (헤드리스 각도별 PNG)
```

- 장면 파일: `{ format, name, units: 'm', style, seed, parts: [{ id, part, params, at, yaw, hidden?, edits? }], views, notes }`. `edits`는 손으로 고친 오브젝트(M11 손으로 고치기). 부품 순서가 중요합니다. 뒤 부품은 앞 부품이 등록한 땅 높이(`ctx.heightAt`)와 정보(`ctx.info.crater`)를 씁니다.
- 부품 값은 부품 정의의 범위로 잘라 냅니다(`normalizeScene`). 없는 부품·겹친 id·범위 밖 값은 `validateScene`이 알려 줍니다.
- 역할(role): `walk` 걷는 면, `solid` 막는 면, `dress` 꾸미기(충돌 없음), `ref` 미리보기 전용(내보내지 않음). M3 검사와 M5 콜리전이 이 구분을 씁니다.
- 걷는 면에는 노이즈를 넣지 않습니다. 디자이너가 정한 숫자를 검사가 그대로 재기 위해서입니다. 노이즈는 꾸미기·절벽·비탈에만 씁니다.
- 색: 조각의 꼭짓점 색은 sRGB로 저장하고, 화면에서 선형으로 바꿉니다. 재질 색은 `style.js` 팔레트 키로만 부릅니다.
- 자리 표시(markers): 화구 중심, 림 높이, 용암 면, 곶 끝. 이름과 위치만 있고 동작은 없습니다.
- 용암 빛(점광)은 화면용이고 내보내지 않습니다.
- 서버: `GET/POST /api/scene`, `POST /api/scene/save`(scenes/에 저장), SSE `scene` 이벤트로 열린 에디터가 바로 바뀝니다(`select`를 주면 그 부품을 고름). M2의 MCP는 이 길을 씁니다.

부품 (M1)

| 부품 | 하는 일 | 걷는 면 |
| --- | --- | --- |
| `craterRing` | 림 + 안쪽 경사 + 바깥 절벽·비탈 | 림·경사 |
| `lava` | 용암면 (빛나는 면, 굳은 껍질 무늬) | 예 (판정은 게임 쪽) |
| `bridge` | 판자 다리, 받침돌, 들보, 돌기둥, 난간(선택) | 판 |
| `ledge` | 바깥으로 튀어나온 바위 곶 | 윗면 |
| `ashCloud` | 림 아래 화산재 구름 | 아니오 |
| `rocks` | 고리 위 바위 무리 (충돌 선택) | 아니오 |
| `charTrees` | 탄 나무, 불씨 | 아니오 |
| `scaleRef` | 크기 기준 장작 (캡슐) | 미리보기 전용 |

## 대화로 고치기 (M2)

```
사람 ── MakerHub 에이전트 창 / Claude Code
          │ MCP (stdio)
          ├─ server/mcp.mjs ──HTTP──> server/server.mjs ──SSE──> 열린 /scene 에디터 (바로 바뀜)
          │     scene_get · scene_parts · scene_patch · scene_undo        │
          │     scene_render · scene_select · scene_save                  └─ 사람이 고른 부품 → /api/scene/select → scene_get에 보임
          │                                  └─ server/scene-renderer.mjs (헤드리스 Chrome 한 페이지를 계속 씀, 에디터와 같은 그리기)
          └─ makerhub/server.ts (포트 없음): scene_parts · scene_patch · scene_render — 파일을 읽고 새 파일을 씀, 그림은 page.route로
```

- 고치기 연산은 `src/scene/patch.js` 한 곳(순수 JS): `set`, `move`, `add`, `remove`, `hide`, `rename`, `note`, `view`, `asset`, `removeAsset`, `palette`, `object`(M11). 잘못된 연산은 건너뛰고 이유를 돌려줍니다. 범위 밖 값은 잘라 내고 알려 줍니다.
- 되돌리기: 서버가 장면을 바꿀 때마다 직전 장면을 쌓습니다(최대 100). `scene_patch` 한 번, 에디터 슬라이더 한 번(0.2초 묶음)이 한 단계입니다.
- 결정 기록(`note`)은 장면 파일 안에 남습니다. 부품 이름을 바꾸면 기록의 부품 id도 따라 바뀝니다.
- `scene_render`는 JPEG(1280×720)를 대화창에 돌려줍니다. 고른 부품은 노란 외곽선입니다.

## 맵 모양 검사 (M3)

- 게임 프로필: `profiles/<이름>.json`. 장면의 `profile` 칸이 가리킵니다. Bonkfire: 캡슐 반지름 0.42 m·반높이 0.96 m, 걷기 경사 44.8°, 스텝 0.45 m, 둘 나란히(가장자리 여유 0.4 m), 낙사 깊이 8 m, 위험 재질 `lava`, 삼각형 예산 30만.
- `src/scene/checks.js`는 부품 값이 아니라 **지은 메시**를 잽니다. 걷는 면·막는 면 삼각형을 2 m 격자에 넣고 세로 광선으로 아래를 봅니다.

| id | 재는 것 | 판정 |
| --- | --- | --- |
| `walk_slope` | 걷는 면 삼각형 경사 (80°보다 가파른 옆면은 바닥이 아니라 뺌, 위험 재질 면 제외) | 최대 ≤ 걷기 경사 |
| `abreast` | 다리 판의 가로 폭 (부품 방향을 되돌려 잼) | ≥ 캡슐 지름 × 명수 + 여유 × (명수 + 1) |
| `spawn_safe` | 스폰 자리 캡슐 둘레 9곳 아래 | 모두 걷는 면, 위험 재질 아님, 스텝 안, 걷기 경사 안 |
| `fall_void` | 림 바깥 고리(3 m 간격), 곶 옆·끝, 용암 위 다리 옆에서 아래로 | 낙사 깊이 안에 설 수 있는 면 없음. 다리 옆은 위험 재질만 허용. 걷기 경사보다 가파른 면은 받아 주지 못하므로 무시. 바닥이 이어지는 곳(스텝 안)은 가장자리가 아니라서 셈에서 뺌 |
| `play_size` | 걷는 면 최대 폭 | 참고 값 (판정 아님) |
| `tris` | 내보낼 삼각형 (`ref` 제외) | ≤ 예산 |

- 에디터: 오른쪽 검사 패널, 실패 부품은 빨간 외곽선, 문제 위치는 빨간 점. 값을 바꿀 때마다 0.15초 뒤 다시 잽니다.
- 화구 링의 용암 밑 턱(용암 반지름 -0.2 m)은 설 수 없는 곳이라 막는 면으로 둡니다 (처음엔 걷는 면이라 56°로 잡혔음).

## 오브젝트·폴리지 생성기 (M4)

```
scene.assets = { burnt_tree: { gen: 'charredTree', params: {...} }, rim_rock: { gen: 'rock', ... } }   ← 이 맵의 에셋 (모양 정의)
scene.parts  = [ { part: 'scatter', params: { asset: 'burnt_tree', count, rMin, rMax, ... } }, ... ]   ← 어디에 몇 개 (배치)
```

- 생성기 약속: `export default { name, label, category, desc, params: { 키: { label, min, max, step, default, unit } }, build(p, rng, kit) }` → `{ parts: [{ mat, pos }] }` (m, Y 위, 원점 = 땅 위 밑동). `kit` = `box, cylinder, cone, blob, lathe, disc, torus, at, place, merge, mat, lerp, clamp` (`src/scene/assets/kit.js`). 같은 (생성기, 값, 시드)면 같은 메시.
- 스타일 규칙(`style.js` → `assetRules`): 분류(tree, rock, grass, prop)마다 삼각형 상한, 높이, 바닥 폭. 재질은 스타일 팔레트 키만.
- `checkAsset`: 시드 5개로 지어서 — 같은 시드 같은 모양, 유한한 숫자, 삼각형, 높이·바닥 폭 범위, 땅에 붙음(뜨면 0.05 m까지, 묻힘은 0.1 m 또는 높이의 10%까지), 팔레트. 기본 생성기는 값 범위의 끝(최솟값·최댓값)에서도 통과해야 합니다(자체 시험).
- 에이전트가 쓰는 생성기: `assets/gen/<이름>.js`. ① 소스 검사(import·require·fetch·eval/Function·process·전역 객체·Math.random·Date·네트워크 금지, 20 KB 이하) ② 불러와 `checkAsset` 통과해야 등록. 실패하면 등록하지 않고(같은 이름의 예전 것은 그대로) 이유를 돌려줍니다. 서버·MakerHub 플러그인·브라우저 에디터가 같은 검사를 합니다. 기본 생성기 이름은 덮어쓸 수 없습니다.
- `scatter`: 고리 영역에 무작위(시드) 배치, 땅 높이(`ctx.heightAt`, 없으면 부품 높이)에 세움, `avoidPlay`면 림 바깥 반지름 + 여유 안에는 안 놓음, 모양 가짓수(variants)만큼 다른 시드의 메시를 재사용(M5 인스턴싱 대비). 놓은 것은 `built.instances`에 `{asset, variant, pos, yaw, s}`로 남습니다.
- 연산: `{ op: 'asset', id, gen?, params }`(값은 합쳐짐, 범위 밖은 잘라 내고 알림), `{ op: 'removeAsset', id }`(쓰는 부품이 있으면 거절).

## 베이크 (M5)
에디터의 장면(부품마다 메시 하나)을 게임에 넣기 좋은 파일로 굳힙니다. 같은 장면이면 같은 결과입니다. 빛 굽기는 엔진이 합니다.

- 코드: `src/bake/bake.js`(순수 JS, 계산), `mesh.js`(꼭짓점 합치기 `weld`, 꼭짓점 묶기 단순화 `cluster`), `gltf.js`(GLB 쓰기), `write.mjs`(Node, 파일 쓰기).
- 단순 충돌체(`src/scene/colliders.js`, 순수 JS): 조각(삼각형 + 역할)을 몸 높이 띠로 잘라 이어진 덩어리마다 가장 꼭 맞는 상자와 원을 구하고, 단면을 여러 높이에서 찍어 그 모양이 실제로 차 있는지(`cover`) 잽니다. 차 있지 않으면 고정 메시는 `left`(메시 충돌만), 반복 오브젝트는 `loose` 표시로 씁니다. 굽기는 `colliders.json`으로 쓰고, 맵 검사는 같은 결과로 `gaps`(몸이 못 지나가는 좁은 틈)와 `uncollided`(보이는데 막지 않는 것)를 참고 값으로 냅니다. 프로필에 `gap: { judge: true }`가 있으면 좁은 틈을 판정합니다. 읽는 법은 `docs/BUNDLE.md`.
- 맵 끝 검사(`src/scene/edges.js`, 순수 JS): 프로필에 `edge: { mode: "blocked", step: 1 }`이 있으면 맵 검사에 `edge_closed`가 붙습니다. 설 수 있는 바닥을 격자(`step` m)로 찍고, 네 방향 이웃으로 바닥이 이어지지 않는 곳(오르막은 걸을 수 있는 경사만큼, 내리막은 `fallDepth`까지는 이어진 것)을 맵 끝으로 봅니다. 그 자리의 몸 높이 세로 면을 막는 면·걷는 면 삼각형과 단순 충돌체가 지나가면 막힌 것이고, 아무것도 없으면 열린 곳(게임이 보이지 않는 벽을 세워야 하는 곳)입니다. 꾸밈만 지나가면 "보이지만 지나감"으로 따로 셉니다. `mode`가 없거나 `fall`이면 지금처럼 `fall_void`만 봅니다. 본보기 프로필: `profiles/walker_closed.json`.
- 바깥 맵(`src/ext/`): MapSmith 장면이 아닌 맵도 같은 검사와 단순 충돌체를 씁니다. `glb.js`가 GLB(압축하지 않은 것, 노드 변환·인덱스·`EXT_mesh_gpu_instancing`)를 월드 좌표 삼각형으로 읽고, `external.js`가 규칙(`{ profile, default, rules: [{ node | mesh | material, role }] }`, `*` 무늬, 먼저 맞는 것이 이김)으로 역할을 줍니다. 파일에 역할이 적혀 있으면(`extras.role`, `walk:…` 이름) 규칙이 없을 때 그것을 씁니다. 결과는 `colliders.json`(굽기와 같은 형식), `checks.json`(걷는 면 경사·`gaps`·`uncollided`·`edge_closed`, 메시마다 받은 역할 표), `top.png`(위에서 본 그림). 모든 메시를 고정 메시로 보므로 덜 찬 덩어리는 `left`로 갑니다. 원본 GLB는 읽기만 합니다.
- 월드 좌표 박스 UV(`src/bake/worlduv.js`, 순수 JS): `worldUV` 옵션(프로필 `bake.worldUV` 또는 굽기 호출)이 있을 때만 두 번째 UV(`TEXCOORD_1`)를 씁니다. 식은 `look.js`의 `boxUv`와 같고, `tile`은 옵션의 재질 표 → 스타일 재질의 `tile` → 2 m 순서입니다. 없으면 설정(`bake.json` settings)에도 남기지 않아 모든 파일이 전과 같습니다. 읽는 법은 `docs/BUNDLE.md`.
- 값: 게임 프로필의 `bake` 칸 (`profiles/bonkfire.json`). `lodCells` 정적 메시 LOD 칸 크기(m), `assetLodRel` 에셋 LOD 칸(에셋 크기에 대한 비율), `lodFeatureRel` 부품 가장 얇은 쪽에 대한 칸 상한 비율(0.5), `collisionCell`·`collisionCellSolid` 콜리전 단순화 칸, `collisionMargin` 걷는 면 둘레 여유, `collisionTolerance` 콜리전-보이는 면 허용 차이, `probeStep` 비교 간격.
- 순서:
  1. 정적 메시: 흩뿌림이 아닌 조각을 `역할|재질|꼭짓점색 여부`로 묶음. LOD는 부품마다 따로 단순화해 이어 붙임(얇은 판자·기둥이 큰 칸에 무너지지 않게).
  2. 인스턴스: 흩뿌린 에셋을 `에셋#변형`마다 메시 한 벌 + 위치 목록으로. 변형 시드는 장면 짓기와 같은 규칙.
  3. 콜리전: 걷는 면(walk)과 막는 면(solid)만. 막는 면은 걷는 면 둘레(여유 포함) 안, 낙사 깊이보다 얕은 것만 남김. 꾸미기(dress)·흩뿌림·참고(ref)는 넣지 않음.
  4. 콜리전 비교: 걷는 면 범위를 `probeStep` 간격으로 위에서 쏘아, 보이는 걷는 면의 첫 높이와 콜리전의 첫 높이를 비교. 차이가 허용 값을 넘거나 콜리전이 없으면(구멍) 실패.
  5. 팔레트: 스타일 재질 색을 8×8 칸으로 모은 PNG 한 장. 모든 메시가 UV로 자기 칸을 가리킴(꼭짓점 색을 쓰는 메시는 흰 칸).
- 파일(`exports/<이름>/bake/`): `map_lod0~2.glb`(정적), `props.glb`(에셋 메시, 원점 기준, `에셋#변형:재질:lodN`), `instances.json`(위치 m·세로축 회전 도·크기), `collision.glb`(`collision:walk`, `collision:solid`, 재질 없음), `baked_full.glb`(LOD0 정적 + 인스턴스를 노드로 — 보기·엔진 확인용), `palette.png`, `markers.json`, `scene.json`(원본 장면), `bake.json`(보고서).
- GLB: 미터, Y 위(장면과 같은 축). 평평한 법선, `COLOR_0`(선형), `TEXCOORD_0`, 노드 `extras`에 역할·재질·부품 이름.
- 확인: `tools/bake-compare.mjs`가 에디터 그림(미리보기 전용 부품은 뺌)과 `baked_full.glb`를 다시 읽은 그림(`/bakeview`)을 같은 각도로 찍어 픽셀 차이를 잽니다.

## 묶음과 엔진 확인 (M6)
- 베이크 폴더가 곧 묶음입니다. `bundle.json`(형식 `mapsmith-bundle`, 판 1)이 목록이고, 읽는 법과 언리얼 결과는 `docs/BUNDLE.md`에 있습니다.
- `bundle.json`의 `expect`: 정적 메시 수, 인스턴스 묶음·개수, LOD별 정적 삼각형, 콜리전 삼각형, 정적 경계, 서는 자리 64곳(콜리전 비교에서 고른 고른 간격 표본)과 허용 차이. 엔진 어댑터는 이것과 비교해 통과·실패를 냅니다.
- `statics[].bounds_m`: 메시별 경계. 엔진의 가져오기 축 변환을 재는 데 씁니다(짐작하지 않음).
- 면 방향 규칙: 모든 기본 모양은 앞면 반시계(밖·위를 봄). `geom.js`의 `disc`·`lathe`(바깥쪽으로 가는 윤곽의 왼쪽)·`torus`를 이 규칙에 맞춤. 자체 시험이 걷는 면을 위에서 재서 확인합니다.
- 언리얼 어댑터 흐름: `push-bundle.mjs`(파일 복사, 에디터 켜기, 리스너가 최신 코드를 읽었는지 하트비트로 확인) → `ue_listener.py` `run_bundle`(레벨, 팔레트 머티리얼, LOD 붙이기, HISM, 콜리전, 빛, 확인) → `shot` 작업으로 장면 각도마다 그림. three.js 시야각은 세로라 가로로 바꿔 넘깁니다.

## 브리프 (M8)
사람과 맵을 만드는 과정을 단계로 안내합니다. 칼데라를 대화로 만든 순서를 그대로 옮겼습니다.
- 코드: `src/scene/brief.js` (순수 JS). 서버(`/api/brief`, `/start`, `/answer`, `/confirm`, `/reopen`), MCP(`brief_*`), MakerHub 플러그인(`brief_*`)이 같이 씁니다.
- 파일: `scenes/<이름>.brief.json` (MakerHub 플러그인은 결과 폴더의 `briefs/<이름>.brief.json`). 칸: `stage`, `profile`, `scene`(장면 파일), `answers`, `refs`(종류 perspective/topdown), `decisions`·`rejected`(글과 이유, 단계), `gates`(확정: 시각, 사람 말, 장면 해시), `shown`(각도 → 보여 준 장면 해시), `baked`(해시, 콜리전 통과, 구멍), `history`.
- 단계와 넘어가는 조건:
  1. `concept` ① 컨셉 듣기 — 필수 질문 5개(game, place, play, structures, style) + 게임 프로필이 있으면 저절로 ②.
  2. `blockout` ② 블록아웃 — 걷는 면이 있는 장면 + 지금 장면 해시의 hero·top 그림을 보여 줌 → **확정 A(concept)**는 사람 말이 있어야 ③.
  3. `refine` ③ 다듬기 — 맵 모양 검사 통과 + 지금 장면의 hero 그림 → **확정 B(bake)**는 사람 말이 있어야 ④.
  4. `bake` ④ 굽기 — 지금 장면 해시를 굽고 콜리전 통과 → 저절로 끝. 실패면 문제를 알리고 `brief_reopen`으로 ③.
- "보여 줬다"는 렌더할 때 그 장면의 해시를 적어 둔 것입니다. 장면이 바뀌면 해시가 바뀌어 다시 보여 줘야 합니다(같은 값으로 돌리면 같은 해시라 다시 안 그려도 됩니다).
- 확정은 큰 단계 두 곳만입니다(2026-12-01 사용자 결정). 사람이 한 말을 그대로 `quote`에 넣어야 하고, 브리프에 남습니다.
- 에디터 오른쪽 위 "만들기 단계" 패널: 단계, 확정과 사람 말, 남은 할 일, 확정 전에 필요한 것, 최근 결정·버린 안.

## 참고 이미지 (M9)
한 장의 사진을 3D로 바꾸지 않습니다. 에이전트가 이미지를 보고 판단하고(컨셉 시트), MapSmith는 숫자로 잽니다.
- 코드: `src/scene/refimg.js`(순수 JS), `src/ref/decode.mjs`(Node: PNG는 pngjs, JPG·WebP·GIF·BMP는 로컬 Chrome의 캔버스로 읽음), `src/ref/refs.mjs`(서버·플러그인 공용).
- 보관: `ref_add`가 `scenes/refs/<맵>/ref<n>_<view|sketch>.<확장자>`로 복사하고 브리프 `refs`에 `{id, file, kind}`. MakerHub 플러그인은 결과 폴더 `briefs/refs/`.
- 컨셉 시트(브리프 `sheet`): `elements[{what, part, where, size, note}]`, `layout`, `scale`, `mood`, `colours`, `fromRefs`.
- 색:
  - 주요 색: Lab 공간 k-means(시작점은 가장 많은 4bit 칸, 그다음은 먼 칸, 12번 반복 — 같은 그림이면 같은 결과).
  - 재질 제안: 장면을 같은 각도로 두 번 그립니다(보통 그림 + 재질마다 단색인 ID 그림). 재질마다 화면에 그려진 평균색 → 가장 가까운 참고 색 → 바탕색을 같은 비율로 바꾼 값을 제안. 빛·그림자가 들어간 색끼리 비교하기 위해서입니다.
  - `scene.palette { 재질: "#색" }`: 스타일 색을 덮어씁니다. 부품의 꼭짓점 색은 `ctx.tint(재질, 색)`으로 같은 비율만큼 바뀝니다. 해시에 들어갑니다.
  - 색 거리: 두 그림 주요 색의 몫으로 가중한 가장 가까운 ΔE 평균(양쪽 평균).
- 스케치(위에서 본 그림): 위가 북(-Z), 오른쪽이 동(+X), 너비 = `sizeM` 미터. 범례 색(ΔE 22 안): 용암 #ff5a1f, 안쪽 경사 #8c3a2a, 림 #d2b48c, 다리 #ffd400, 곶 #8b5a2b, 나무 점 #2f8f4e, 바위 점 #7f7f7f, 스폰 #2a7fff. 흰색·검은색은 바탕(떨어지는 곳).
  - 화구: 용암 반지름은 가운데에서의 거리(98%)와 넓이 중 큰 값(다리가 덮어서), 경사·림은 바깥 거리(97%).
  - 다리: 가까운 조각을 이어 붙인 뒤(0.6 m) 가운데에서 본 방향 분포의 봉우리마다 하나, 방향은 그 띠 안 픽셀의 주축, 길이·폭은 축 방향·가로 분포. yaw = −방향(다리는 로컬 +X).
  - 곶: 조각마다 가운데에서 본 각도(deg), 시작 거리, 길이, 폭. 1 m 미만은 경계 잡음으로 버림.
  - 점: 나무·바위는 개수와 반지름 범위 → 장면의 나무·바위 에셋으로 흩뿌리기(없으면 고른 생성기로 에셋을 만듦), 스폰은 자리마다.
  - 스케치는 줄일 때 가장 가까운 픽셀을 씁니다(평균을 내면 경계에서 두 범례 색이 섞여 다른 범례 색이 됨).
- `scene_sketch`/`sketchFromScene`: 장면을 같은 범례로 위에서 그림(세로 광선의 첫 걷는 면 + 인스턴스·스폰 점). `ref_compare`가 사람 스케치와 영역별 겹친 비율(교집합/합집합)·점 개수를 냅니다.

## 에이전트가 쓰는 부품 (M10)
지금 부품으로 만들 수 없는 것(새 지형·구조물)은 에이전트가 부품 생성기를 직접 씁니다. 에셋 생성기(M4)와 같은 방식입니다.
- 파일: `parts/gen/<이름>.js`. 예: `parts/gen/steppingStones.js`.
- 형식: `export default { name, label, desc, params, build(p, ctx, kit) }` → `{ pieces: [{ mat, role: walk|solid|dress, pos, col?, outline? }], markers?: [{ name, pos, radius? }] }`.
  - params: 숫자 `{ label, min, max, step, default, unit }`, `{ type: 'bool', label, default }`, `{ type: 'enum', label, options, default }`.
  - 로컬 좌표(m, Y 위). 장면이 `at`·`yaw`를 적용합니다. 삼각형 앞면은 반시계(밖·위를 봄).
  - ctx: `rng`(시드 고정, `.next()`), `tint(재질, '#색')`(장면 팔레트를 따름), `info`(읽기만), `seed`.
  - kit: 에셋 키트(box, cylinder, cone, blob, lathe, disc, torus, at, place, merge, mat, lerp, clamp) + `noise`, `polar`, `hex`, `mix`, `paint(piece, (x,y,z)=>[r,g,b])`.
- 소스 규칙: import·파일·네트워크·`Math.random`·`Date`·전역 객체 금지(에셋 생성기와 같은 목록), 20 KB 이하.
- 검사(`checkPart`): 기본값, 기본값 시드 2·3, 숫자 값마다 최소·최대, 참/거짓 바꾸기로 실행 → 오류 없음, 같은 값·시드 같은 모양, 조각 1개 이상, 좌표가 유한한 숫자(9의 배수), 꼭짓점 색(같은 길이, 0~1), 역할, 스타일 재질만, 삼각형 ≤ 60,000, 크기 0.05~400 m, 걷는 면을 위에서 재서 아래를 보는 면 0.
- 등록: 통과하면 `PARTS`에 들어가 `scene_parts`·`scene_patch`·에디터·검사·굽기에서 기본 부품과 똑같이 씁니다. 기본 부품 이름은 덮어쓸 수 없고, 고친 판이 검사에 떨어지면 전에 등록된 판이 남습니다.
- 읽는 곳: 서버 시작·`part_reload`(MCP), 브라우저 에디터(`/api/parts/user` → `/parts/gen/*.js`, 같은 검사), MakerHub 플러그인 시작·`part_reload`, 굽기 CLI.

## 손으로 고치기 (M11)

```
사람 (PC 마우스 · 휴대폰 손가락)
  │  /scene 에디터: 누르면 고름 → 화살표(옮기기)·고리(돌리기) = three.js TransformControls
  │     놓는 순간 연산 하나 → 에디터에서 바로 다시 짓기 + POST /api/scene/patch (되돌리기 한 단계, 다른 화면·에이전트 파일)
  ▼
scene.parts[i].at / yaw            (부품 전체: move 연산)
scene.parts[i].edits[k]            (흩뿌린 오브젝트 하나: object 연산) ──> buildScene ──> 화면 · 검사 · 굽기 모두 같은 결과
```

- 오브젝트 번호 `k`: 흩뿌리기(`scatter`)·땅 덮개(`groundCover`)가 자리 후보를 만든 순서입니다. 손 고침을 적용하기 전에 세므로, 하나를 지우거나 옮겨도 다른 오브젝트의 번호와 자리는 그대로입니다. 개수를 늘려도 앞 번호는 같은 자리입니다. 범위·시드 같은 흩뿌리기 값을 바꾸면 번호가 다른 오브젝트를 가리킬 수 있습니다(에디터 부품 칸에 "손으로 고친 것 N개"와 [모두 원래대로]가 보입니다).
- `edits[k]`: `{ pos: [x, z] 월드 m, yaw: 도, s: 배 }` 중 고친 것만, 또는 `{ del: true }`. 옮긴 오브젝트는 새 자리의 땅 높이(`ctx.heightAt`)에 다시 세웁니다. 값은 `normalizeEdits`가 정리합니다(돌림 0~360, 크기 0.05~20).
- 연산 `{ op: 'object', id, k, pos?, yaw?, s?, del?, reset? }`. `reset: true`는 그 하나, `reset: 'all'`은 그 부품의 손 고침 전부를 지웁니다. 흩뿌리기·땅 덮개가 아닌 부품, 개수보다 큰 번호는 거절합니다. 손 고침이 없으면 장면 해시가 전과 같습니다.
- 화면에서 하나 고르기: 흩뿌리기 조각은 재질별로 합친 메시라서, 조각마다 `inst = [k, 삼각형 수, …]` 번호표를 붙여 둡니다. 광선이 맞은 삼각형 번호로 오브젝트를 찾습니다. 고르면 그 삼각형을 합친 메시에서 잠시 빼서(`view.lift`) 따로 움직이고, 놓으면 장면을 다시 짓습니다.
- 부품 전체를 옮길 때는 부품 메시를 받침(pivot, 부품 경계 상자 바닥 가운데)에 붙여 움직입니다. 놓을 때 받침의 이동 t·돌림 r에서 새 `at = c + t + R(r)(at - c)`, `yaw + r`를 계산합니다.
- 휴대폰과 좁은 화면(폭 1100 px 이하, MakerHub 가운데 화면 포함): 패널은 아래 시트 두 개(부품·값 / 검사·기록), 손잡이를 1.5배로, 한 손가락은 화면 돌리기, 두 손가락은 확대·이동. 손잡이 위가 아니면 누름 = 고르기.
- 파일: `?file=<MapSmith 폴더 안 .scene.json>`으로 열면(`POST /api/scene/open`) [저장]이 그 파일에 씁니다(`scenes/`의 맵은 저절로 저장되어 [저장]이 없음). MakerHub 플러그인 `scene_edit`은 원본(scenes/)을 결과 폴더에 복사해서 이 주소를 줍니다. 사람이 저장한 뒤 에이전트는 같은 파일로 다음 도구를 부릅니다.
- MakerHub 휴대폰 화면은 PC 터미널에 나온 포트만 열어 주므로, 에디터 서버는 MakerHub 터미널에서 켭니다(`npm start`, 에이전트는 `terminal_run`).

## 맵 품질: 땅 색 · 안개 · 무리 짓기 (2026-12-02)

- 땅 색 패스 `src/scene/groundshade.js` (순수 JS): 모든 부품을 지은 뒤 걷는 면(꼭짓점 색이 있는 것)의 색만 바꿉니다. 꼭짓점 자리는 그대로라 검사·콜리전은 같습니다.
  - 물체 밑동 그늘: 땅 높이(`heightAt`)에서 0.6 m 안에 있는 다른 부품의 꼭짓점을 0.5 m 칸에 표시하고, 1.6 m 안의 칸 수만큼 땅을 어둡게(최대 42%) 합니다. 땅을 등록한 부품(화구 링 등) 자신과 풀·불씨·재 구름은 세지 않습니다.
  - 밟힌 자리: 부품이 `ctx.info.wear`에 `{ pos, r, k? }`를 넣으면(다리 양끝, 곶 입구) 그 둘레를 `path` 색 쪽으로 밝힙니다. 가장자리는 노이즈로 흐트러뜨립니다.
- 화구 링 색: 림은 큰 얼룩(어두운 현무암 / 밝은 재), 잔 무늬, 용암 쪽 그을린 띠, 바깥 가장자리 어둡게. 안쪽 비탈은 0.8 m마다 줄을 나눠 굳은 껍질 줄무늬가 보이게 했습니다(모양은 같은 평면).
- 안개(카툰 스타일): 카메라가 보는 곳(`setView`의 look, 에디터는 회전 중심) 바로 뒤에서 시작합니다. 어느 거리에서 봐도 보는 곳은 또렷하고 그 너머만 흐려집니다. 'real' 스타일은 그대로.
- 화면 기준 AO(GTAO)는 카툰 스타일에 넣어 봤다가 뺐습니다: 외곽선 껍데기 때문에 바위·다리가 통째로 까매지고 모서리에 줄이 생겼습니다. 카툰은 위의 밑동 그늘로 대신합니다.
- 흩뿌리기 `clump`(무리 짓기, 0~0.95, 기본 0)·`clumpR`(무리 크기 m): 0보다 크면 그 비율만큼의 오브젝트가 앞서 놓인 큰 것(우두머리) 둘레에 작게 붙습니다. 0이면 난수 순서가 전과 같아 해시도 같습니다.

## 화산 고품질 스타일 `volcanic` (2026-12-02)

"그래픽 모드를 입힌 것 같은" 화면. 보기 전용입니다(굽기 묶음에는 지금처럼 색만 들어가고, 셰이더·질감은 엔진이 따로 만듭니다).
- 땅 질감(`textures.js`, 시드 노이즈로 만듦, 파일 내려받지 않음): `basalt`(비튼 균열의 현무암), `ash`(재 + 자갈), `scoria`(구멍 난 분석). 재질에 `vcol: true`면 질감 × 부품 꼭짓점 색 × `vbright` — 땅 색 패스의 얼룩·그을림·밟힌 자리·밑동 그늘이 질감 위에 그대로 보입니다. 꼭짓점 색이 없는 조각은 `plain` 색.
- 용암(`lavashader.js`): 월드 XZ 기준 셰이더. 천천히 흐르는(도메인 비틀기) 굳은 껍질 판 사이로 균열이 빛나고, 녹은 웅덩이가 맥박처럼 밝아집니다. 1보다 밝은 색을 내서 빛 번짐(UnrealBloomPass)이 잡습니다.
- 화면 처리: 칠한 하늘 돔 + 그 하늘로 만든 환경광, ACES 톤 매핑, GTAO, 빛 번짐, 보는 곳 기준 안개, 용암 점광 2.2배, 용암에서 올라가는 불티 260개.
- 휴대폰·터치 기기(`createSceneView({ lite })`)는 GTAO를 뺍니다.
- 스타일 바꾸기: 연산 `{ op: 'style', style }`, 에디터 왼쪽 위 스타일 칸. 되돌리기 됩니다.
- 잰 값 (2026-12-02, RTX 2060 SUPER, 에디터 1024×716): 한 장 그리기 카툰 2.1 ms, volcanic 7.5 ms. 실제 휴대폰은 재지 않았습니다.
- 굽기와 스타일: 엔진에 넘기는 재질 색은 `bakeColor(m)` = `plain`(질감 바탕이 흰색인 화산 땅) 또는 `color`, 빛나는 재질은 `isGlow(m)`(glow + 흐르는 용암). 재질 색 바꾸기(palette)의 기준색도 같은 `bakeColor`입니다.
- 칼데라 기본 스타일은 2026-12-02부터 `volcanic`(사용자 결정).

## 화면 효과 `look` (2026-12-02)

- 장면 파일 `look: { 키: 값 }`. 스타일 값 위에 덮어씁니다. 보이는 것만 바뀌고 맵 모양·검사·굽기·해시는 그대로입니다.
- 키와 범위는 `src/scene/style.js`의 `LOOK` 한 곳: 빛(exposure, sun, sunEl, sunAz, ambient, ao), 빛 번짐(bloom, bloomRadius, bloomThreshold), 안개·하늘(fogColor, fogStart, fogDepth, skyLow, skyMid, skyHigh), 용암(lavaHeat, lavaSpeed, lavaCrack, lavaMelt, lavaLight), 불티(embers, emberSize, emberHeight). 각 값은 그 스타일에 해당할 때만 보이고 받습니다(예: 카툰에는 빛 번짐·흐르는 용암 없음).
- `styleOf(scene)`가 palette와 look을 적용한 스타일 사본을 돌려주고, 화면(view.js)·용암 셰이더는 그 값을 씁니다. `lookTable(scene)` = 지금 값·스타일 값·바꿨는지(에디터와 에이전트 요약).
- 연산 `{ op: 'look', values: { 키: 값 | null }, reset?: 'all' }`. 범위 밖은 자르고 단계에 맞춥니다. 없는 키·이 스타일에 없는 키는 거절.
- 에디터: 왼쪽 위 "화면 효과" 접이 칸. 끄는 동안은 화면만 미리 보고, 놓으면 연산 하나(되돌리기 한 단계). 바꾼 값은 주황 글씨와 ↺(그 값만 원래대로). 휴대폰은 AO를 그리지 않으므로 AO 줄을 숨깁니다.

## 여기 없는 것 만들기 (2026-12-04)

- 장면 에디터(`/map/<이름>`) 왼쪽 위 칸에 글을 적으면 이 PC에 로그인된 Claude Code가 열려 있는 장면을 고칩니다(`server/ask.mjs`). 부탁마다 `claude -p`를 한 번 실행하고, 같은 맵에서 이어 말하면 `--resume`.
- 새 맵은 내 맵 화면(`/`)에서 부탁합니다. 빈 장면 `my_map_<번호>`를 열고 시작합니다(저장소에는 올리지 않음).
- 권한: 파일은 열린 맵의 `parts/gen/ask_<맵>_*.js`와 `assets/gen/ask_<맵>_*.js`만 씁니다. 명령 실행·인터넷·저장·굽기·되돌리기 도구는 없습니다. 환경 변수에서 CLAUDE*·ANTHROPIC*를 빼서 API 요금이 나가지 않습니다. 생성기는 기존 검사를 통과해야 등록됩니다.
- 주소: `POST /api/ask {text, newMap?}`, `/api/ask/stop`, `/api/ask/revert`(부탁 전으로), `GET /api/ask`. 다른 사이트에서 온 요청은 거절합니다. 만드는 동안에는 다른 맵을 열 수 없습니다.
- 장면의 `title`은 화면에 보이는 이름입니다.
- `ask_*` 파일은 맵이 쓰고 있을 수 있어 저절로 지우지 않습니다.

## 내 맵 (2026-12-04)

- [다른 이름으로 저장]에서 폴더를 고른 맵과 MakerHub 프로젝트에 만든 맵은 `<폴더>/mapsmith/<제목>/<키>_<번호>.scene.json`입니다. 옆에 `parts/`, `assets/`(새로 만든 모양), `bake/`가 있습니다. 고른 폴더 목록은 `scenes/.games.json`(이 PC만), 폴더 표시는 `mapsmith/mapsmith.json`. 표시 없는 `mapsmith` 폴더에는 쓰지 않습니다.
- 모양은 MapSmith의 `parts/gen`, `assets/gen`에서 만들고 게임 폴더와 맞춥니다(더 새 파일이 이김). 글로 부탁할 때 Claude의 쓰기 권한은 게임 폴더로 넓히지 않습니다.
- 다른 폴더로 옮기면(`map_move`) 이름이 바뀌고(모양 파일도 새 이름), 예전 파일은 휴지통에 남습니다. 게임 맵의 휴지통은 `mapsmith/.trash/`(git 제외).
- MakerHub 플러그인: `map:<이름>`은 내 맵입니다. 파일을 바로 고치고, 열린 에디터는 파일이 바뀐 것을 보고 따라갑니다. 고치기 전 상태는 `scenes/.undo/`에 하나 남습니다(`map_undo`).
- 맵 하나 = `scenes/<이름>.scene.json` = 주소 `/map/<이름>`. 목록은 `/`(`src/editor/maps.html`), 파일 일은 `server/maps.mjs`.
- 고칠 때마다 저절로 저장합니다. 열어 보기, 그림 그리기, 파일이 밖에서 바뀐 것은 저장하지 않습니다. 시험·렌더 도구는 `MAPSMITH_AGENT_FILES=0`으로 저장을 끕니다.
- 기본 맵(`EXAMPLES`)을 고치면 복사본 `my_map_<번호>`로 이어집니다(`map-name` 이벤트로 화면 주소도 바뀜). 되돌리기 기록은 맵 하나 안에서만 씁니다.
- 새로 만든 모양(`ask_<맵>_*.js`)은 맵마다 따로입니다. 복사하면 파일과 이름을 새로 만듭니다. 에셋 난수는 생성기 이름에서 나오므로 복사본에 `like: '<원래 이름>'`을 넣어 같은 모양을 지킵니다. 다른 파일이 쓰는 이름은 등록을 거절합니다.
- 지운 맵은 `scenes/trash/`에 남고 번호는 다시 쓰지 않습니다.
- 주소: `GET /api/maps`, `/api/maps/picture/<이름>`, `POST /api/maps/{copy,rename,delete,restore,move,connect,disconnect,pick-folder}`(pick-folder는 이 PC에 윈도우 폴더 선택 창을 엶, `server/pick-folder.mjs`). 한 번에 한 맵만 열립니다. 다른 맵 화면에서 늦게 온 변경은 409로 거절합니다.

## 화면 효과를 게임으로 (2026-12-04)

- 화면 효과를 그리는 코드는 `src/scene/look.js` 하나입니다. 에디터(`view.js`)가 쓰고, 굽기가 값(`look.json`)과 함께 맵 폴더에 복사합니다. three.js는 인자로 받습니다. 이 파일은 `textures.js`, `lavashader.js` 말고는 아무것도 가져오지 않습니다.
- 쓰는 법은 docs/BUNDLE.md. 효과만 다시 넣기는 `writeLook`(`tools/bake.mjs --look`).
