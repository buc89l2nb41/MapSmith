// node tools/bake.mjs [scenes/caldera.scene.json] [outDir]   -> exports/<scene>/bake/ by default
// node tools/bake.mjs <scene> [outDir] --world-uv            also bake world box UVs (TEXCOORD_1; tile per material from the style, else 2 m)
// node tools/bake.mjs <scene> <baked map folder> --look        only the screen effects (light, fog, lava...); the map's shapes stay
import fs from 'node:fs';
import path from 'node:path';
import { writeBake, writeLook } from '../src/bake/write.mjs';
import { loadUserGenerators } from '../src/scene/assets/user.mjs';
import { loadUserParts } from '../src/scene/partsUser.mjs';

const [file = 'scenes/caldera.scene.json', outArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (process.argv.includes('--look')) {
  const files = writeLook(JSON.parse(fs.readFileSync(file, 'utf8')), outArg);
  console.log(`화면 효과만 넣었습니다 → ${outArg} (${files.join(', ')})`);
  process.exit();
}
await loadUserGenerators('.');
await loadUserParts('.');
const scene = JSON.parse(fs.readFileSync(file, 'utf8'));
const profile = scene.profile ? JSON.parse(fs.readFileSync(path.join('profiles', `${scene.profile}.json`), 'utf8')) : null;
const out = outArg || path.join('exports', scene.name, 'bake');
const r = writeBake(scene, profile, out, process.argv.includes('--world-uv') ? { worldUV: profile?.bake?.worldUV || true } : {});
const { before: B, after: A, collisionMatch: C } = r.report;
console.log(`${scene.name} 베이크 ${r.report.ms} ms (파일 쓰기 포함 ${r.report.writeMs} ms) → ${out}`);
console.log(`  그리기 호출  ${B.drawCalls} → ${A.drawCalls}  (메시 ${B.meshes} → 정적 ${A.staticMeshes} + 인스턴스 묶음 ${A.instanceGroups}, 인스턴스 ${A.instances}개)`);
console.log(`  삼각형 LOD  ${A.trisPerLod.join(' / ')}  (베이크 전 ${B.tris})`);
console.log(`  콜리전      ${A.collisionTris} 삼각형 (도달 못 하는 ${A.collisionDroppedTris}개 뺌) · 보이는 면과 차이 최대 ${C.maxDevM} m, 구멍 ${C.holes} (${C.probes}곳) → ${C.pass ? '통과' : '실패'}`);
if (r.report.settings.worldUV) console.log(`  월드 UV      TEXCOORD_1 (재질별 반복 크기는 bundle.json materials.*.worldUV)`);
if (r.report.after.colliders != null) console.log(`  단순 충돌체  ${r.report.after.colliders}개 (상자·원, colliders.json)`);
console.log(`  팔레트      ${r.report.after.materials}개 재질, ${A.paletteBytes} B`);
for (const [f, n] of Object.entries(r.files)) console.log(`  ${f.padEnd(16)} ${(n / 1024).toFixed(1)} KB`);
process.exitCode = C.pass ? 0 : 2;
