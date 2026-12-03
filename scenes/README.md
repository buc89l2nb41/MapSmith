# 장면 파일 (에이전트용 안내)

MapSmith 도구(MCP)를 쓸 수 없는 에이전트(예: MakerHub 에이전트 창)는 **이 폴더의 장면 파일을 직접 고칩니다.**
MapSmith 서버(`npm start`)가 켜져 있으면 파일이 바뀐 것을 0.3초 안에 알아채고, 그 맵이 열린 에디터(http://127.0.0.1:5190/map/<이름>)를 바로 바꿉니다.

## 순서
1. `scenes/<이름>.scene.json`을 읽습니다 (지금 맵: `caldera.scene.json`).
2. 부품 값과 범위는 `src/scene/parts.js`의 `params`를 봅니다 (`N(라벨, 최소, 최대, 간격, 기본값, 단위)`).
3. 사람이 말한 것만 고칩니다. 이유가 있으면 `notes`에 `{ "text": "...", "parts": ["부품 id"] }`를 하나 더합니다.
4. 고친 뒤 1~2초 기다렸다가 결과를 읽습니다:
   - `scenes/.renders/<이름>.status.json` — 바뀐 것(`changes`), 문제(`warnings`, `error`), 해시, 삼각형 수, 사람이 에디터에서 고른 부품(`selected`)
   - `scenes/.renders/<이름>_hero.jpg`, `_play.jpg`, `_edge.jpg` — 전체 / 게임 카메라 / 절벽 각도 그림
5. 그림을 직접 보고 사람에게 짧게 알립니다. 숫자는 status.json에 있는 것만 말합니다.

## 규칙
- JSON 형식을 지킵니다. 깨지면 status.json의 `error`에 이유가 나옵니다.
- 부품 하나: `{ "id": "bridge_ne", "part": "bridge", "params": { ... }, "at": [x, y, z], "yaw": 도 }`. 단위는 m, y가 위입니다.
- 없는 값·범위 밖 값은 서버가 잘라 내고 `warnings`로 알려 줍니다.
- 되돌리기: 사람에게 에디터를 쓰라고 하거나, 이전 값으로 다시 고칩니다.
- 게임 로직(용암 덩어리 동작, Burn, 낙사 판정)은 장면에 넣지 않습니다. 맵 모양만 고칩니다.
- 나무·바위·소품 모양은 `assets`(예: `"burnt_tree": { "gen": "charredTree", "params": { "height": 4, "girth": 0.3 } }`)에서 바꿉니다. 생성기와 값 범위는 `src/scene/assets/builtin.js`, `assets/gen/*.js`. 배치(개수·영역)는 `scatter` 부품입니다.
