# MapSmith 맵 묶음 읽는 법 (게임 쪽 안내)

MapSmith가 구운 맵 하나는 폴더 하나입니다(`exports/<이름>/bake/`). 엔진은 `bundle.json`을 먼저 읽고, 거기 적힌 파일을 가져오면 됩니다.
MapSmith는 게임 저장소의 원래 파일을 고치지 않습니다(사람이 고른 게임의 `mapsmith` 폴더에만 씁니다). 이 폴더를 게임 쪽이 가져가서 씁니다.

## 들어 있는 것
| 파일 | 내용 | 엔진에서 |
|---|---|---|
| `bundle.json` | 목록, 축·단위, 재질 값, 가져온 뒤 맞아야 할 숫자(`expect`) | 가장 먼저 읽음 |
| `map_lod0.glb`, `map_lod1.glb`, `map_lod2.glb` | 지형·다리·곶 같은 고정 메시. 재질마다 메시 하나(`walk:plank` = 걷는 면, 판자). 세 파일의 메시 이름이 같음 | LOD0 메시에 LOD1·2를 붙임. 보이기만, 충돌 없음 |
| `props.glb` | 반복 오브젝트(탄 나무·바위 등) 메시. 원점 기준. 이름 `에셋#변형:재질:lodN` | 인스턴스 메시 (언리얼은 HISM) |
| `instances.json` | `에셋#변형`마다 위치(m)·세로축 회전(도)·크기 | 위 메시를 이 위치에 배치 |
| `collision.glb` | `collision:walk`(걷는 면), `collision:solid`(막는 면). 플레이어가 닿는 곳만, 단순화됨 | 보이지 않게, 복잡한 충돌을 단순 충돌로 사용 |
| `palette.png` | 재질 색 칸(8×8 픽셀씩). 모든 메시 UV가 자기 칸을 가리킴 | 최근접 필터, 밉맵 없음 |
| `markers.json` | 이름과 위치만 있는 자리 표시(분화구 중심, 림 높이, 용암 면, 곶 끝, 스폰 등) | 게임 로직이 위치를 읽어 씀. 동작은 게임이 정함 |
| `look.js`, `textures.js`, `lavashader.js`, `look.json` | 화면 효과: 에디터가 쓰는 three.js 코드 그대로 + 이 맵의 값(빛·안개·하늘·질감·용암·빛 번짐·불티) | three.js 게임은 불러서 씀(아래). 다른 엔진은 `look.json`의 값만 참고 |
| `baked_full.glb` | LOD0 + 인스턴스를 노드로 다 넣은 파일 | 눈으로 확인할 때만 |
| `scene.json`, `bake.json` | 원본 장면, 굽기 보고서 | 기록 |

## 축과 단위
- 모든 파일은 glTF 그대로입니다: 미터, +Y 위, 오른손 좌표.
- 꼭짓점 색(`COLOR_0`)은 선형 값입니다. 용암처럼 꼭짓점 색이 있는 메시는 팔레트 흰 칸을 가리킵니다.
- 빛나는 재질(`bundle.json`의 `materials.<이름>.glow`)은 같은 색을 발광으로도 씁니다.
- 빛·그림자·툰 셰이딩·외곽선은 three.js 게임이면 `look.js`가 그립니다. 다른 엔진에서는 게임 쪽 머티리얼이 정합니다.

## three.js 게임에서 화면 효과 쓰기 (0.170에서 확인)
```js
const { createLook } = await import(/* @vite-ignore */ new URL(base + 'look.js', location.href).href);
const style = await (await fetch(base + 'look.json')).json();
const look = createLook(THREE, { EffectComposer, RenderPass, GTAOPass, UnrealBloomPass, OutputPass, Sky }, { renderer, scene, camera, style });
look.dressAll(gltf.scene);        // map_lod*.glb. 인스턴스 메시는 userData를 옮긴 뒤 look.dressBaked(mesh)
look.addLava(lavaSurfaceMarker);  // markers.json의 lava_surface가 있을 때
look.render(lookAt);              // renderer.render 대신 매 프레임. lookAt = 카메라가 보는 곳
look.resize();                    // renderer.setSize 다음
```
- `THREE`와 addons는 게임의 것을 넘깁니다. 이미 있는 빛은 `lights: { hemi, sun }`으로 넘길 수 있습니다. `lite: true`(휴대폰)는 AO를 뺍니다.
- `look.json`의 `changed`는 사람이 이 맵에서 바꾼 값의 이름입니다.
- 효과만 바꿨으면 다시 굽지 않고 `node tools/bake.mjs <장면> <맵 폴더> --look`. 맵 모양과 콜리전은 그대로입니다.

## 맞는지 확인하는 숫자 (`bundle.json`의 `expect`)
- `staticMeshes`, `instanceGroups`, `instances`, `trisPerLodStatic`, `collisionTris`: 가져온 뒤 개수와 삼각형 수.
- `staticBounds_m`: 고정 메시 전체 경계.
- `standSamples_m`: 걷는 면 위 64곳(x, 서는 높이, z). 위에서 아래로 쏘면 이 높이에서 콜리전에 맞아야 합니다(`standTolerance_m` 안).

## 언리얼 5.4에서 (MapSmith 어댑터가 하는 일, 게임 쪽 코드의 본보기)
`node adapters/unreal/push-bundle.mjs exports/caldera/bake [--project <폴더>]` — Python 플러그인만 켠 아무 UE 5.4 프로젝트에서 됩니다. 에디터 안 코드는 `adapters/unreal/ue_listener.py`의 `run_bundle`입니다.

1. 새 레벨 `/Game/MapSmith/<이름>/L_<이름>`.
2. `palette.png` → 텍스처(최근접, 밉맵 없음). 머티리얼 두 개: `M_MS_Base`(팔레트 × 꼭짓점 색 → 바탕색), `M_MS_Glow`(같은 색 × 4 → 발광). 시험용이고, 게임은 자기 툰 머티리얼을 씁니다.
3. `map_lod0~2.glb`를 가져와, LOD0 메시마다 같은 이름의 LOD1·LOD2 메시를 LOD로 붙임(`StaticMeshEditorSubsystem.set_lod_from_static_mesh`). 액터마다 충돌 없음.
4. `props.glb` + `instances.json` → `에셋#변형:재질`마다 HISM 컴포넌트 하나, 위치마다 인스턴스 하나. 충돌 없음.
5. `collision.glb` → 보이지 않는 액터, 복잡한 충돌을 단순 충돌로(`CTF_USE_COMPLEX_AS_SIMPLE`), `BlockAll`.
6. 확인: 개수·LOD별 삼각형·경계를 `expect`와 비교, `standSamples_m` 64곳을 위에서 아래로 쏘아 콜리전 높이 비교.

### 축 (잰 값)
언리얼 glTF 가져오기는 메시를 스스로 변환합니다. 어댑터는 가져온 메시 12개의 경계를 `bundle.json`의 `statics[].bounds_m`와 비교해 변환을 고릅니다(부호 있는 축 바꾸기 8가지 중 오차가 가장 작은 것).
- 결과 (2026-11-30, UE 5.4): **UE (X, Y, Z) cm = (x, z, y) × 100**. 오차 0.05 cm, 두 번째로 맞는 변환은 642 cm 어긋남.
- glTF는 오른손, 언리얼은 왼손 좌표라 축 하나가 뒤집힙니다. 그래서 `instances.json`의 세로축 회전은 **언리얼 yaw = −yaw_deg** 입니다.
- `markers.json`과 장면 카메라도 같은 변환을 씁니다.

### 면 방향
- 모든 삼각형은 앞면이 반시계(glTF 규칙)이고, 걷는 면은 위를 봅니다. 엔진은 한 면 충돌·뒷면 컬링을 그대로 써도 됩니다.
- 처음 시험에서 원판·회전체·도넛 모양이 거꾸로 감겨 있어 콜리전 추적이 64곳 중 10곳만 맞았습니다. MapSmith 화면은 양면으로 그려서 안 보였던 문제입니다. 고친 뒤 64/64이고, 자체 시험이 "위에서 처음 닿는 걷는 면은 위를 본다"를 잽니다.

### 칼데라를 넣어 본 결과 (2026-11-30, i7-8086K, UE 5.4, 새 빈 프로젝트)
| 항목 | 묶음 | 언리얼 |
|---|---|---|
| 정적 메시 | 12 | 12 (각 LOD 3단계) |
| 삼각형 LOD0 / 1 / 2 (정적) | 72,176 / 68,590 / 42,839 | 72,176 / 68,590 / 42,839 |
| 인스턴스 | 66 (12묶음) | 66 (HISM 12개, 묶음마다 개수 같음) |
| 콜리전 삼각형 | 16,590 | 12,472 + 4,118 = 16,590 |
| 정적 메시 경계 | — | 최대 차이 0.04 cm |
| 서는 자리 64곳 | 기준 높이 | 64곳 모두 맞음, 최대 차이 0.1 cm (허용 12 cm) |

- 걸린 시간: 에디터 켜기 15~18 s(처음 한 번), 에디터 안 가져오기 20.2 s(이미 켜져 있을 때; 메시 가져오기 5.4 s, LOD 붙이기·배치 8.4 s) ~ 59.6 s(켠 직후, 셰이더 준비 포함), 스크린샷 3장 포함 전체 43.6~107.6 s.
- 콜리전 수는 M7에서 단순화를 덩어리별로 바꾼 뒤 다시 잰 값입니다(바꾸기 전 16,219).
- 스크린샷: `exports/caldera/bake/unreal_hero.png`, `unreal_play.png`, `unreal_edge.png`. 빛은 확인용(해 + 반대쪽 보조광 + 용암 점광)입니다.
- 다른 점: 절벽 꼭짓점 색이 sRGB 0.18~0.35로 어두워서, 물리 기반 빛에서는 거의 검게 보입니다. MapSmith 화면은 툰 밴드 때문에 더 밝습니다. 게임 툰 머티리얼에서 맞출 부분입니다.

## Bonkfire 쪽에서 할 일 (제안)
- 묶음 폴더를 게임 저장소의 원하는 곳에 복사하고, 위 1~5단계를 게임의 툰 머티리얼로 바꿔 실행합니다(`ue_listener.py`의 `run_bundle`을 그대로 옮겨도 됩니다).
- `markers.json`의 이름(분화구 중심, 림 높이, 용암 면, 곶 끝, 스폰)을 게임 로직(용암 덩어리, 낙사 높이 등)에 연결합니다.
- MapSmith가 맵을 다시 구우면 같은 이름의 파일만 바뀝니다. `bundle.json`의 `sceneHash`로 버전을 구분합니다.
