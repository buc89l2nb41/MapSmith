# MapSmith 작업 안내

브리프는 `PROMPT.md`, 구조는 `docs/DESIGN.md`, 진행 기록은 `docs/PROGRESS.md`에 있습니다.

## 실행
- 내 맵: `npm start` 후 http://127.0.0.1:5190/ — 맵마다 주소가 있습니다(`/map/<이름>`). `/scene`은 지금 열린 맵을 보여 줍니다(도구용). 장면 파일 `scenes/*.scene.json`, 부품 `src/scene/parts.js`, 작업 목록 `docs/PLAN.md`
- 장면 렌더: `node tools/scene-render.mjs scenes/caldera.scene.json media/m1 [hero play edge top]` (자기 서버를 5192에 켬)
- 장면 MCP 시험: `node tools/mcp-scene-smoke.mjs` (자기 서버 5204, 저장하지 않음) · 내 맵 시험: `node tools/m12-maps.mjs` (임시 복사본, 5203) → `media/m12/` · 대화 재연 녹화: `node tools/m2-replay.mjs` (자기 서버 5193)
- MakerHub 에이전트 창 녹화(M7): MakerHub `npm start`(8770) + MapSmith 플러그인 붙인 뒤 `node tools/m7-makerhub.mjs --engine cursor` → `media/m7/` (무료 MapSmith 카드만 승인)
- 컨셉 그림(비교 기준): `node tools/concept.mjs caldera hero play edge`
- 베이크: `node tools/bake.mjs [scenes/caldera.scene.json]` → `exports/<이름>/bake/` · 전/후 비교 그림: `node tools/bake-compare.mjs` (자기 서버 5196) · 구운 파일 보기: http://127.0.0.1:5190/bakeview?dir=exports/caldera/bake
- 월드 좌표 박스 UV(두 번째 UV)도 굽기: `node tools/bake.mjs <장면> [폴더] --world-uv` (재질별 `tile`은 프로필 `bake.worldUV`, 읽는 법 `docs/BUNDLE.md`) · 늘린 상자 비교 그림 `node tools/s2-worlduv.mjs` (자기 서버 5205) → `media/s2/`
- 이미 구운 맵에 화면 효과만 다시 넣기: `node tools/bake.mjs scenes/<이름>.scene.json <맵 폴더> --look` (맵 모양·콜리전은 그대로)
- MapSmith로 만들지 않은 맵(게임이 내보낸 GLB) 검사·충돌체: `node tools/glb-check.mjs <맵.glb> <규칙.json> [결과 폴더]` → `colliders.json`, `checks.json`, `top.png`. 규칙은 "이름 무늬 → 걷는 면/막는 것/꾸밈"(`src/ext/external.js`), 본보기 `tools/fixtures/street_test.rules.json`. 플러그인 도구는 `glb_check`. 시험용 GLB 다시 만들기 `node tools/make-glb-fixture.mjs`
- 들판 에디터(첫 판): http://127.0.0.1:5190/field
- 다른 포트로 켜기: `node server/server.mjs --port 5191`
- MCP 서버(에이전트용): `npm run mcp` (stdio). `.mcp.json`에 등록돼 있습니다. 에디터 서버가 켜져 있어야 합니다.
- MakerHub 플러그인: `npm run makerhub` (`makerhub/server.ts`, stdio, 포트 없음). 설명 파일 `makerhub-plugin.json`. `makerhub/hub.ts`는 MakerHub 시작 틀 그대로라 고치지 않습니다.
  약속 검사: `node ../MakerHub/scripts/check-plugin.mjs . --skip-paid-refusal` (먼저 `node tools/export.mjs field`로 `exports/field`를 만들어 둡니다)
- 내보내기 CLI: `node tools/export.mjs <field|highlands|lakeland|woods|spec.json> [출력폴더]`
- 자체 시험: `npm test` (결정성, 검사기, 내보내기 왕복, GLB 구조, 설정 자르기)
- MCP 시험: `node tools/mcp-smoke.mjs` (에디터 서버 필요)
- 실제 화면·녹화·속도: `node tools/media.mjs [shots|video|bench|all]` → `media/` (자기 서버를 5191에 켭니다. 녹화는 Playwright가 받아 둔 ffmpeg를 씁니다)
- 묶음을 언리얼에 넣어 확인(M6, 시험 프로젝트 `../MapSmithUE`): `node adapters/unreal/push-bundle.mjs exports/caldera/bake` → `unreal_bundle.json`(비교 결과), `unreal_<각도>.png`. 묶음 읽는 법은 `docs/BUNDLE.md`
- 언리얼(UE 5.4 + PromptEditor 플러그인 프로젝트, 들판 첫 판): `node adapters/unreal/push.mjs exports/<이름>`
  에디터가 꺼져 있으면 Python 플러그인을 켠 채로 열고 `adapters/unreal/ue_listener.py`를 실행합니다. 리스너는 파일이 바뀌면 다시 읽습니다.

## 규칙
- 문구는 쉬운 존댓말로 씁니다.
- README와 화면의 수치는 실제로 잰 것만 씁니다. 잰 날짜와 PC를 함께 적습니다.
- mock 이미지, 자리표시 영상은 넣지 않습니다.
- 특정 기존 게임의 맵·이름·에셋을 따라 만들지 않습니다. 품질 목표는 "고전 3D 액션 어드벤처의 필드 느낌"까지만 적고 게임 이름은 공개 파일에 넣지 않습니다.
- 회사 이름, 지원 사실, 참고한 다른 사람 프로젝트 이름·URL은 공개 파일에 넣지 않습니다.
- 커밋과 push는 사용자가 diff를 본 뒤 하자고 할 때만 합니다. 커밋 끝: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- `../MakerHub`, `../PromptEditor`의 파일은 고치지 않습니다 (PromptEditor 프로젝트의 `Saved/MapSmith/`에 작업 파일을 두는 것만 합니다).

## 코드 규칙
- `src/core/`, `src/check/`, `src/render/topdown.js`는 DOM 없이 도는 순수 JS입니다. 브라우저 워커와 Node가 같은 코드를 씁니다.
- core에서 `Math.random()`, `Date.now()`, 삼각함수를 쓰지 않습니다(삼각함수는 소품 메시와 화면 쪽만). 난수는 `rng.js`의 시드 스트림이나 `hash32`만 씁니다.
- 같은 시드·설정이면 같은 해시여야 합니다. 바꾼 뒤 `npm test`와 `node tools/media.mjs bench`(브라우저=Node 해시)를 돌립니다.
- 설정 형식을 바꾸면 `src/core/spec.js`의 `FORMAT_VERSION`을 올리고 DESIGN.md를 고칩니다.

## 사람이 손으로 고칠 때 (M11)
- 에디터(`/scene`)에서 사람이 부품·나무·바위를 끌어 옮기고 지웁니다. 고친 것은 부품의 `edits`(오브젝트 하나)와 `at`·`yaw`(부품 전체)에 남습니다. `scene_get`으로 보고 덮어쓰지 않습니다. 에이전트가 오브젝트 하나를 고칠 때는 `{op:"object", id, k, pos?, yaw?, s?, del?, reset?}`.
- MakerHub: 사람이 "손으로 고칠래"라고 하면 `scene_edit {file}`(내 맵은 `map:<이름>`) → edit.txt의 주소를 그대로 보여 줍니다. 서버가 꺼져 있으면 edit.txt의 명령을 `terminal_run`으로(승인 뒤) 켜고 다시 부릅니다. 사람이 [저장]한 뒤에는 edit.txt의 "고칠 파일"을 다음 도구의 `file`로 넘깁니다.
- 시험: `node tools/m11-hand.mjs`(자기 서버 5202, PC·휴대폰 화면) → `media/m11/`

## 내 맵
- 맵은 고칠 때마다 저절로 저장됩니다. 보통은 `scenes/my_map_<번호>.scene.json`, 다른 폴더를 고른 맵은 `<폴더>/mapsmith/<제목>/`(맵, 새로 만든 모양, `bake/`)입니다.
- MapSmith는 혼자서도 쓰는 도구입니다. 웹 화면에 게임이나 MakerHub 전용 기능을 넣지 않습니다(다른 폴더는 [다른 이름으로 저장]). MakerHub 연결은 플러그인 쪽에만 둡니다.
- 다른 폴더에는 사람이 고른 폴더의 `mapsmith` 안에만 씁니다. 그 폴더를 이미 다른 용도로 쓰면 쓰지 않고 다른 이름을 물어봅니다. `scene_patch`도 열린 맵 파일을 바로 바꿉니다. 잘못 고쳤으면 `scene_undo`.
- 기본 맵(칼데라)은 원본으로 둡니다. 고치면 내 맵에 복사본(`my_map_<번호>`)이 생기고, 그 뒤로는 복사본이 열려 있습니다. 게임에 다시 넣을 때는 어느 맵 파일인지 확인합니다.
- 다른 맵의 `ask_` 모양을 쓰지 않습니다. 맵을 복사하면 모양 파일도 복사됩니다.

## 여기 없는 것 만들기
- `/map/<이름>` 왼쪽 위 칸에서 사람이 글로 부탁하면 `server/ask.mjs`가 이 PC의 Claude를 불러 열린 장면을 고칩니다. 쓸 수 있는 파일은 그 맵의 `parts/gen/ask_<맵>_*.js`, `assets/gen/ask_<맵>_*.js`뿐입니다. 이 권한을 넓히지 않습니다.

## MakerHub 에이전트 창
사람이 자기 맵을 말하면 `map_list`로 찾아 `file: "map:<이름>"`을 다른 도구에 넘깁니다. 그 맵이 바로 바뀌고 저장됩니다(`map_undo`로 되돌림). 새 맵은 `map_new {title, project}`, 게임 폴더로 옮기기는 `map_move {map, project}`. project는 지금 열린 프로젝트의 실제 폴더입니다.
MakerHub에 MapSmith 플러그인이 붙어 있으면 `plugin_list` → `plugin_call`로 `scene_render`·`scene_check`·`scene_patch`·`scene_bake`를 씁니다(Claude Code·Cursor 둘 다). 내 맵이 아닌 장면 파일은 `scene_patch`가 결과 폴더에 새 파일을 쓰므로, 다음 호출은 그 파일 경로(`outputs/makerhub/...`)를 `file`로 넘깁니다.

## MapSmith 도구가 없는 에이전트
장면 파일을 직접 고칩니다. 순서와 규칙은 `scenes/README.md`에 있습니다. 요약:
1. `scenes/caldera.scene.json`을 고칩니다 (값 범위는 `src/scene/parts.js`).
2. 1~2초 뒤 `scenes/.renders/caldera.status.json`(바뀐 것·문제·고른 부품)과 `scenes/.renders/caldera_hero.jpg`·`_play.jpg`·`_edge.jpg`를 읽고 그림을 직접 봅니다.
3. MapSmith 서버(`npm start`)가 켜져 있어야 합니다. 꺼져 있으면 사람에게 켜 달라고 합니다.

## 사람과 새 맵을 만들 때 (브리프, M8)
1. `brief_start {name}` → `brief_next`가 지금 단계·할 일·물어볼 것·확정 조건을 알려 줍니다. 사람 말 한 번마다, 도구를 쓴 뒤에 다시 봅니다.
2. ① 컨셉 듣기: 물어볼 것을 두세 개씩 사람 말로 묻고 `brief_answer`로 적습니다. 짐작한 것은 적지 않고 물어봅니다.
3. ② 블록아웃: `scene_parts`로 부품을 보고 `scene_patch`로 짓고, `scene_render`로 hero·play·top을 보여 줍니다. 바꾼 이유는 `brief_answer {decisions}`, 버린 안은 `{rejected}`.
4. 확정 A·B는 사람이 직접 "이대로 가자"/"구워 줘"라고 했을 때만 `brief_confirm {gate, quote: 사람 말 그대로}`. 에이전트가 스스로 확정하지 않습니다.
5. ③ 다듬기는 아래 "장면을 고칠 때"와 같습니다. ④ `scene_bake`. 콜리전이 실패하면 사람에게 알리고 `brief_reopen`.
6. MakerHub 플러그인에서는 `scene_patch`·`scene_render`·`scene_bake`에 `brief` 이름을 같이 넘기고, `file`은 guide.txt의 "지금 장면 파일"을 씁니다.
- 참고 이미지(M9): 사람이 이미지를 주면 `ref_add {file, kind: perspective|topdown}` → 이미지를 직접 보고 `brief_answer {sheet}`로 컨셉 시트. 스케치는 `ref_layout {ref, sizeM}`의 ops를 사람과 확인하고 `scene_patch`. 색은 `ref_palette {ref, view}`의 제안을 사람과 고른 뒤 `scene_patch {op:"palette"}`. `ref_compare`로 나란히 보여 줍니다. 스케치 범례·방향(위가 북)은 `scene_sketch`로 본보기를 보여 줄 수 있습니다.
- 시험: `node tools/m9-refs.mjs`(자기 서버 5199) → `media/m9/` · 시험용 스케치 다시 만들기 `node tools/make-sketch-fixture.mjs`
- 시험: `node tools/brief-smoke.mjs`(서버 흐름, 자기 서버 5197) · `node tools/brief-plugin-smoke.mjs`(플러그인 흐름) · 녹화 `node tools/m8-replay.mjs`(자기 서버 5198) → `media/m8/`

## 에이전트로 장면을 고칠 때 (새 방향)
1. `scene_get`으로 지금 장면·사람이 고른 부품·결정 기록을 봅니다. 값 범위는 `scene_parts`.
2. 사람 말 한 번에 `scene_patch` 한 번. 이유가 있으면 `note`로 남깁니다. 고친 뒤 `render: ["hero"]` 등으로 그림을 같이 받아 확인합니다.
3-1. 지금 부품으로 만들 수 없는 지형·구조물은 `parts/gen/<이름>.js`에 부품 생성기를 쓰고 `part_reload`로 검사·등록합니다(규칙은 `part_reload` 설명과 docs/DESIGN.md "에이전트가 쓰는 부품", 예: `parts/gen/steppingStones.js`). 거절되면 이유를 고쳐 다시 올립니다. 시험: `node tools/m10-parts.mjs`(자기 서버 5200) → `media/m10/`
3. 나무·바위·소품 모양은 `scene_assets`로 보고 `scene_patch`의 `{op:"asset", id, params}`로 바꾼 뒤 `asset_render`로 확인합니다. 없는 종류는 `assets/gen/<이름>.js`에 생성기를 쓰고(규칙은 `asset_reload` 설명과 docs/DESIGN.md "오브젝트·폴리지 생성기") `asset_reload`로 검사·등록합니다. 거절되면 이유를 고쳐 다시 올립니다.
4. 마음에 안 들면 `scene_undo`. 가리킬 때는 `scene_select`. 맵 모양은 `scene_check`로 잽니다(`scene_patch` 결과에도 붙어 옴). 실패를 숫자 맞추기로 숨기지 않습니다.
5. 저장은 저절로 됩니다. 다른 이름으로 남길 때만 `scene_save`. 게임에 넣을 파일은 `scene_bake` (콜리전 판정이 실패면 이유를 사람에게 알립니다).

## 에이전트로 맵을 만들 때
1. `map_presets`로 예시와 값의 범위를 봅니다. `map_set {preset}`으로 시작합니다.
2. `map_patch`로 값을 조금씩 바꿉니다. 결과에 검사 판정이 바로 붙어 옵니다. 에디터 화면도 바로 바뀝니다.
3. 실패 항목을 보고 고칩니다. 예: 길 경사 실패 → `road.maxGrade`를 낮추거나 `terrain.plateau`·`terrain.rim`을 줄임. 물 비율 실패 → `water.level`. 인스턴스 예산 → `scatter.spacing`을 늘림.
4. `map_render`(위에서 본 그림)와 `map_view`(3D 화면)로 그림을 직접 봅니다. 숫자만 보고 끝내지 않습니다.
5. 통과하면 `map_export`로 내보냅니다.
