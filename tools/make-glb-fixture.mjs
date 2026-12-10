// node tools/make-glb-fixture.mjs  -> tools/fixtures/street_test.glb (+ street_test.rules.json)
// A small street written as a plain GLB, as a game would export its own map: nothing in it says what is floor
// and what is wall. Used by the self test and the plugin contract test of glb_check.
import fs from 'node:fs';
import { writeGlb } from '../src/bake/gltf.js';
import { box, cylinder, mat, applyMat } from '../src/scene/geom.js';

const at = (piece, t, yawDeg = 0) => new Float32Array(applyMat(mat.trs(t, [0, (yawDeg * Math.PI) / 180, 0]), piece.pos));
const quad = (x0, z0, x1, z1, y = 0) => new Float32Array([x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0]);
const join = (list) => { const o = new Float32Array(list.reduce((s, a) => s + a.length, 0)); let n = 0; for (const a of list) { o.set(a, n); n += a.length; } return o; };
const meshes = [
  { name: 'street_ground', matName: 'asphalt', pos: quad(-20, -8, 20, 8) },
  // shops along the north side; the 0.4 m slit between shop_b and shop_c is the kind of gap a body gets stuck in
  { name: 'shop_a', matName: 'plaster', pos: at(box(8, 4, 5), [-12, 2, -5.5]) },
  { name: 'shop_b', matName: 'plaster', pos: at(box(8, 4, 5), [-2, 2, -5.5]) },
  { name: 'shop_c', matName: 'brick', pos: at(box(8, 4, 5), [6.4, 2, -5.5]) },
  { name: 'kiosk', matName: 'wood', pos: at(box(2, 2.2, 1.4), [9, 1.1, 3], 25) },
  { name: 'lamp_posts', matName: 'iron', pos: join([-14, -4, 6, 16].map((x) => at(cylinder(0.12, 0.12, 4, 10), [x, 2, 6.5]))) },
  { name: 'awning', matName: 'cloth', pos: at(box(8, 0.1, 1.5), [-2, 2.8, -2.4]) },
  { name: 'bushes', matName: 'leaf', pos: join([-17, -9, 12].map((x) => at(box(1.4, 1, 1.2), [x, 0.5, 7.2]))) },
  // walls: west end closed, south side closed, east end open on purpose (3 m), north side closed by the shops and walls
  { name: 'wall_west', matName: 'brick', pos: at(box(0.3, 1.9, 16.6), [-20.2, 0.95, 0]) },
  { name: 'wall_south', matName: 'brick', pos: at(box(40.6, 1.9, 0.3), [0, 0.95, 8.2]) },
  { name: 'wall_north', matName: 'brick', pos: join([at(box(4.4, 1.9, 0.3), [-18, 0.95, -8.2]), at(box(10, 1.9, 0.3), [15.3, 0.95, -8.2]), at(box(36, 1.9, 0.3), [-2, 0.95, -8.2])]) },
  { name: 'wall_east', matName: 'brick', pos: join([at(box(0.3, 1.9, 6.6), [20.2, 0.95, -5]), at(box(0.3, 1.9, 6.6), [20.2, 0.95, 5])]) },
];
fs.writeFileSync('tools/fixtures/street_test.glb', writeGlb({ meshes: meshes.map((m) => ({ ...m, noMaterial: false, uv: [0.5, 0.5] })), sceneName: 'street_test' }));
fs.writeFileSync('tools/fixtures/street_test.rules.json', JSON.stringify({
  profile: { base: 'walker_closed', capsule: { radius: 0.32, halfHeight: 0.9 } },
  default: 'solid',
  rules: [{ node: '*ground*', role: 'walk' }, { material: 'leaf', role: 'dress' }],
}, null, 2) + '\n');
console.log('tools/fixtures/street_test.glb', fs.statSync('tools/fixtures/street_test.glb').size, 'B');
