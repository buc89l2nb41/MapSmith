// Three.js view of a built scene. The look itself (materials, light, fog, sky, glow) is drawn by look.js, which games use too.
// Used by the scene editor and by the headless renderer (tools/scene-render.mjs).
import * as THREE from 'three';
import { hexToRgb, styleOf } from './style.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { createLook } from './look.js';

const ADDONS = { EffectComposer, RenderPass, GTAOPass, UnrealBloomPass, OutputPass, Sky };

// lite: phones and other touch devices skip the ambient occlusion pass (the heaviest post effect)
export function createSceneView(canvasParent, { preserve = true, lite = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  canvasParent.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 3000);
  const root = new THREE.Group();
  scene.add(root);
  let styleKey = null, look = null;
  const focus = new THREE.Vector3(); // what the camera looks at: fog starts just in front of it, so the subject stays clear and what lies beyond fades
  const byPart = new Map(); // partId -> [meshes]
  let selected = null;

  function setStyle(sceneObj) {
    const key = `${sceneObj.style}|${JSON.stringify(sceneObj.palette || {})}|${JSON.stringify(sceneObj.look || {})}`;
    if (key === styleKey) return;
    styleKey = key;
    look?.dispose();
    look = createLook(THREE, ADDONS, { renderer, scene, camera, style: styleOf(sceneObj), lite });
  }

  function clear() {
    look?.clearLava();
    for (const list of byPart.values()) for (const m of list) { m.geometry.dispose(); }
    root.clear(); byPart.clear(); // lights added in load() go too
  }

  // built = buildScene(...) result
  function load(built) {
    setStyle(built.scene);
    if (lifted) { scene.remove(lifted.pivot); lifted = null; }
    clear();
    for (const pc of built.pieces) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pc.pos, 3));
      if (pc.col) { // pieces store sRGB colours; three.js wants linear vertex colours
        const lin = new Float32Array(pc.col.length);
        for (let i = 0; i < lin.length; i++) { const c = pc.col[i]; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
        geo.setAttribute('color', new THREE.BufferAttribute(lin, 3));
      }
      geo.computeVertexNormals();
      if (pc.uv) geo.setAttribute('uv', new THREE.BufferAttribute(pc.uv, 2));
      const mesh = look.dress(new THREE.Mesh(geo), pc.mat, { outline: pc.outline });
      mesh.userData = { partId: pc.partId, role: pc.role, mat: pc.mat, inst: pc.inst || null };
      for (const om of mesh.children) om.userData.partId = pc.partId;
      root.add(mesh);
      if (!byPart.has(pc.partId)) byPart.set(pc.partId, []);
      byPart.get(pc.partId).push(mesh);
    }
    for (const m of built.markers) if (m.name === 'lava_surface') look.addLava(m, { parent: root });
    paint();
  }

  const selInk = new THREE.MeshBasicMaterial({ color: 0xffe14a, side: THREE.BackSide });
  const badInk = new THREE.MeshBasicMaterial({ color: 0xff2a2a, side: THREE.BackSide });
  let problemParts = new Set();
  const problemGroup = new THREE.Group();
  scene.add(problemGroup);
  function paint() {
    for (const [id, list] of byPart) for (const m of list) {
      const om = m.children[0];
      if (om) om.material = id === selected ? selInk : problemParts.has(id) ? badInk : look.ink;
    }
  }
  function highlight(partId) { selected = partId; paint(); }
  // check results: red outline on parts with problems, red dots on problem spots
  function problems(partIds = [], points = []) {
    problemParts = new Set(partIds);
    problemGroup.clear();
    const dot = new THREE.SphereGeometry(0.35, 10, 6), red = new THREE.MeshBasicMaterial({ color: 0xff2a2a, depthTest: false });
    for (const [x, y, z] of points) { const m = new THREE.Mesh(dot, red); m.position.set(x, y + 0.2, z); m.renderOrder = 20; problemGroup.add(m); }
    paint();
  }

  const ray = new THREE.Raycaster();
  function pick(ndcX, ndcY) { return pickHit(ndcX, ndcY)?.partId || null; }
  // what is under the pointer: the part, and for scattered objects the object number k
  function pickHit(ndcX, ndcY) {
    ray.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const hits = ray.intersectObjects(lifted ? [...root.children, lifted.pivot] : root.children, true).filter((h) => h.object.visible && h.object.userData.partId && !h.object.userData.outline && !h.object.userData.ghost);
    if (!hits.length) return null;
    const h = hits[0], inst = h.object.userData.inst;
    let k = null;
    if (inst && h.faceIndex != null) for (let i = 0, t = 0; i < inst.length; i += 2) { t += inst[i + 1]; if (h.faceIndex < t) { k = inst[i]; break; } }
    return { partId: h.object.userData.partId, k, point: h.point.toArray() };
  }
  // ground height under (x, z) from the walk surfaces shown (skips the parts in `skip`)
  const down = new THREE.Raycaster();
  function groundAt(x, z, skip = []) {
    down.set(new THREE.Vector3(x, 2000, z), new THREE.Vector3(0, -1, 0));
    const hits = down.intersectObjects(root.children, true).filter((h) => h.object.userData.role === 'walk' && !skip.includes(h.object.userData.partId) && !h.object.userData.ghost);
    return hits.length ? hits[0].point.y : null;
  }

  // hand editing. lift(partId, k, at): take object k out of the merged meshes into a pivot you can move;
  // partPivot(partId, at, yaw): put a whole part on a pivot. drop() puts everything back as it was.
  let lifted = null;
  const tmpM = new THREE.Matrix4();
  function lift(partId, k, at) {
    drop();
    const pivot = new THREE.Group(); pivot.position.set(...at); scene.add(pivot);
    const saved = [];
    for (const mesh of byPart.get(partId) || []) {
      const inst = mesh.userData.inst; if (!inst) continue;
      let t0 = null, t1 = 0;
      for (let i = 0, t = 0; i < inst.length; i += 2) { if (inst[i] === k) { t0 = t; t1 = t + inst[i + 1]; break; } t += inst[i + 1]; }
      if (t0 == null) continue;
      for (const m of [mesh, ...mesh.children]) {
        const a = m.geometry.attributes.position, part = a.array.slice(t0 * 9, t1 * 9);
        saved.push([a, t0 * 9, part]);
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(part.slice(), 3));
        if (m.geometry.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.geometry.attributes.uv.array.slice(t0 * 6, t1 * 6), 2));
        if (m.geometry.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(m.geometry.attributes.color.array.slice(t0 * 9, t1 * 9), 3));
        g.computeVertexNormals(); g.translate(-at[0], -at[1], -at[2]);
        const gm = new THREE.Mesh(g, m.userData.outline ? selInk : m.material); gm.userData = { ghost: true }; gm.castShadow = true;
        pivot.add(gm);
        a.array.fill(0, t0 * 9, t1 * 9); a.needsUpdate = true; // hide in the merged mesh
      }
    }
    lifted = { pivot, saved, meshes: [] };
    return pivot;
  }
  // the pivot sits at the middle of the part's bounding box (on its floor), not at the part's origin
  function partPivot(partId) {
    drop();
    const meshes = byPart.get(partId) || [];
    const box = new THREE.Box3(); for (const m of meshes) box.expandByObject(m);
    if (box.isEmpty()) return null;
    const c = box.getCenter(new THREE.Vector3()); c.y = box.min.y;
    const pivot = new THREE.Group(); pivot.position.copy(c); scene.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const m of meshes) pivot.attach(m);
    lifted = { pivot, saved: [], meshes, at: c.toArray(), yaw: 0 };
    return pivot;
  }
  function drop() {
    if (!lifted) return;
    const { pivot, saved, meshes } = lifted;
    for (const [a, o, part] of saved) { a.array.set(part, o); a.needsUpdate = true; }
    if (meshes.length) { pivot.position.set(...lifted.at); pivot.rotation.set(0, (lifted.yaw * Math.PI) / 180, 0); pivot.updateMatrixWorld(true); for (const m of meshes) root.attach(m); }
    for (const c of [...pivot.children]) if (c.userData.ghost) c.geometry.dispose();
    scene.remove(pivot);
    lifted = null;
  }
  // a ring on the ground under a picked object
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.1, 40), new THREE.MeshBasicMaterial({ color: 0xffe14a, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.9 }));
  ring.rotation.x = -Math.PI / 2; ring.renderOrder = 30; ring.visible = false; scene.add(ring);
  function mark(pos, radius = 1) { if (!pos) { ring.visible = false; return; } ring.position.set(pos[0], pos[1] + 0.08, pos[2]); ring.scale.setScalar(radius); ring.visible = true; }

  function setView(v) {
    camera.fov = v.fov || 40; camera.position.set(...v.pos); camera.lookAt(...v.look); camera.updateProjectionMatrix();
    focus.set(...v.look);
  }
  function setFocus(p) { focus.copy(p); } // the editor passes its orbit target every frame
  function resize(w, h) { renderer.setSize(w, h); look?.resize(); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  // material id pass: each material in its own flat colour (sRGB exact), no outlines, sky or fog
  const ID_COLORS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#ff8000', '#80ff00', '#0080ff', '#ff0080', '#8000ff', '#00ff80', '#ffffff', '#404040', '#ff8080', '#80ff80', '#8080ff', '#c0c000'];
  let idMode = false, idMats = null, idMap = null;
  function setIdMode(on) {
    idMode = !!on;
    if (idMode && !idMats) {
      idMats = {}; idMap = {};
      Object.keys(look.mats).forEach((k, i) => { const hex = ID_COLORS[i % ID_COLORS.length]; idMap[k] = hex; idMats[k] = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...hexToRgb(hex), THREE.SRGBColorSpace), side: THREE.DoubleSide, fog: false, toneMapped: false }); });
    }
    return idMap;
  }
  function render() {
    if (!idMode) { if (look) look.render(focus); else renderer.render(scene, camera); return; }
    const swapped = [], hidden = [];
    root.traverse((o) => { if (o.isMesh && o.userData.mat && idMats[o.userData.mat]) { swapped.push([o, o.material]); o.material = idMats[o.userData.mat]; } else if (o.isMesh && o.userData.outline && o.visible) { hidden.push(o); o.visible = false; } });
    const sv = look.sky.visible, fog = scene.fog, bg = scene.background;
    look.sky.visible = false; scene.fog = null; scene.background = new THREE.Color(0, 0, 0);
    renderer.render(scene, camera);
    for (const [o, m] of swapped) o.material = m; for (const o of hidden) o.visible = true;
    look.sky.visible = sv; scene.fog = fog; scene.background = bg;
  }
  return { renderer, scene, camera, load, highlight, problems, pick, pickHit, groundAt, lift, partPivot, drop, mark, setView, setFocus, resize, render, setIdMode, get selected() { return selected; } };
}
