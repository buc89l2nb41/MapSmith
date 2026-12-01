// Three.js view of a built scene in the scene's style: banded toon shading, ink outlines, sky, fog.
// Used by the scene editor and by the headless renderer (tools/scene-render.mjs).
import * as THREE from 'three';
import { STYLES, hexToRgb, styleOf } from './style.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeTexture } from './textures.js';

export function createSceneView(canvasParent, { preserve = true } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  canvasParent.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 3000);
  const root = new THREE.Group();
  scene.add(root);
  let styleKey = null, mats = {}, ink = null, grad = null, sky = null, sun = null, hemi = null, pbr = false, composer = null, size = [1, 1], realSky = null, envRT = null;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const byPart = new Map(); // partId -> [meshes]
  let selected = null;

  function setStyle(sceneObj) {
    const key = `${sceneObj.style}|${JSON.stringify(sceneObj.palette || {})}`;
    if (key === styleKey) return;
    styleKey = key;
    const st = styleOf(sceneObj);
    const b = st.bands.map((v) => Math.round(v * 255));
    grad = new THREE.DataTexture(new Uint8Array(b.flatMap((v) => [v, v, v, 255])), b.length, 1);
    grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
    ink = new THREE.MeshBasicMaterial({ color: st.outline.color, side: THREE.BackSide });
    mats = {};
    pbr = st.render === 'pbr';
    renderer.toneMapping = pbr ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    renderer.toneMappingExposure = pbr ? st.exposure ?? 0.5 : 1;
    if (realSky) { scene.remove(realSky); realSky = null; }
    if (envRT) { envRT.dispose(); envRT = null; }
    scene.environment = null;
    composer = null;
    if (pbr) {
      for (const [k, m] of Object.entries(st.materials)) {
        const col = new THREE.Color().setRGB(...hexToRgb(m.color), THREE.SRGBColorSpace);
        if (m.kind === 'glow') { const g = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 2.2, side: THREE.DoubleSide }); mats[k] = { plain: g, vcol: g }; continue; }
        const t = m.tex ? makeTexture(THREE, m.tex) : null;
        const make = (vc) => new THREE.MeshStandardMaterial({ color: col, map: t?.map || null, normalMap: t?.normalMap || null, normalScale: new THREE.Vector2(1, 1), roughness: m.rough ?? 0.9, metalness: m.metal ?? 0, vertexColors: vc, side: THREE.DoubleSide, alphaTest: t?.alpha ? 0.5 : 0 });
        // textured materials ignore the parts' toon vertex colours (they would darken and oversaturate the texture)
        mats[k] = t ? { plain: make(false), vcol: make(false), tile: m.tile || 2 } : { plain: make(false), vcol: make(true), tile: m.tile || 2 };
      }
    } else for (const [k, m] of Object.entries(st.materials)) {
      const col = new THREE.Color().setRGB(...hexToRgb(m.color), THREE.SRGBColorSpace);
      const at = m.tex ? makeTexture(THREE, m.tex) : null; // toon styles use a texture only for transparent cards (leaves)
      if (at?.alpha) { const t2 = new THREE.MeshToonMaterial({ color: col, map: at.map, gradientMap: grad, side: THREE.DoubleSide, alphaTest: 0.5 }); mats[k] = { plain: t2, vcol: t2 }; continue; }
      mats[k] = {
        plain: m.kind === 'glow' ? new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }) : new THREE.MeshToonMaterial({ color: col, gradientMap: grad, side: THREE.DoubleSide }),
        vcol: m.kind === 'glow' ? new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }) : new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad, side: THREE.DoubleSide }),
      };
    }
    // sky dome + fog + lights
    if (sky) scene.remove(sky);
    const g = new THREE.SphereGeometry(1500, 32, 16), p = g.attributes.position, c = [];
    const [lo, mid, hi] = st.sky.map((h) => new THREE.Color().setRGB(...hexToRgb(h), THREE.SRGBColorSpace));
    for (let i = 0; i < p.count; i++) { const t = Math.max(0, Math.min(1, p.getY(i) / 500 + 0.15)); const col = t < 0.35 ? lo.clone().lerp(mid, t / 0.35) : mid.clone().lerp(hi, (t - 0.35) / 0.65); c.push(col.r, col.g, col.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
    scene.add(sky);
    scene.fog = new THREE.Fog(st.fog.color, st.fog.near, st.fog.far);
    if (pbr) { // physical sky + image-based light from it, ambient occlusion
      sky.visible = false;
      realSky = new Sky(); realSky.scale.setScalar(2500);
      const u = realSky.material.uniforms, s = st.sun || {};
      u.turbidity.value = s.turbidity ?? 6; u.rayleigh.value = s.rayleigh ?? 1.5; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
      const phi = THREE.MathUtils.degToRad(90 - (s.elevation ?? 40)), theta = THREE.MathUtils.degToRad(s.azimuth ?? 200);
      const sunV = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
      u.sunPosition.value.copy(sunV);
      const skyScene = new THREE.Scene(); const tmp = new Sky(); tmp.scale.setScalar(2500); Object.assign(tmp.material.uniforms.sunPosition.value, sunV); for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) tmp.material.uniforms[k].value = u[k].value; skyScene.add(tmp);
      envRT = pmrem.fromScene(skyScene); scene.environment = envRT.texture;
      scene.add(realSky);
      st.light = { ...st.light, sunDir: [sunV.x * 100, sunV.y * 100, sunV.z * 100] };
    } else if (sky) sky.visible = true;
    if (hemi) scene.remove(hemi); if (sun) scene.remove(sun);
    hemi = new THREE.HemisphereLight(st.light.hemiSky, st.light.hemiGround, st.light.hemiIntensity);
    sun = new THREE.DirectionalLight(st.light.sun, st.light.sunIntensity);
    sun.position.set(...st.light.sunDir); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
    const ext = st.shadowExtent || 45;
    Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 400 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = pbr ? 0.03 : 0;
    if (pbr) {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const ao = new GTAOPass(scene, camera, size[0], size[1]); ao.updateGtaoMaterial({ radius: 1.2, distanceFallOff: 1, thickness: 1.5 }); ao.blendIntensity = 0.9;
      composer.addPass(ao);
      composer.addPass(new OutputPass());
      composer.setSize(size[0], size[1]);
    }
    scene.add(hemi, sun);
  }

  function clear() {
    for (const list of byPart.values()) for (const m of list) { m.geometry.dispose(); }
    root.clear(); byPart.clear(); // lights added in load() go too
  }

  // built = buildScene(...) result
  function load(built) {
    setStyle(built.scene);
    clear();
    const st = styleOf(built.scene);
    const uvFor = (pos, tile) => { // box projection per triangle: the axis the face looks along picks the plane
      const uv = new Float32Array((pos.length / 3) * 2);
      for (let i = 0; i < pos.length; i += 9) {
        const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
        const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
        for (let k = 0; k < 3; k++) { const x = pos[i + k * 3], y = pos[i + k * 3 + 1], z = pos[i + k * 3 + 2], o = (i / 3 + k) * 2; if (ny >= nx && ny >= nz) { uv[o] = x / tile; uv[o + 1] = z / tile; } else if (nx >= nz) { uv[o] = z / tile; uv[o + 1] = y / tile; } else { uv[o] = x / tile; uv[o + 1] = y / tile; } }
      }
      return uv;
    };
    for (const pc of built.pieces) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pc.pos, 3));
      if (pc.col) { // pieces store sRGB colours; three.js wants linear vertex colours
        const lin = new Float32Array(pc.col.length);
        for (let i = 0; i < lin.length; i++) { const c = pc.col[i]; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
        geo.setAttribute('color', new THREE.BufferAttribute(lin, 3));
      }
      geo.computeVertexNormals();
      const m = mats[pc.mat] || mats.rock;
      if (pc.uv) geo.setAttribute('uv', new THREE.BufferAttribute(pc.uv, 2));
      else if (pbr) geo.setAttribute('uv', new THREE.BufferAttribute(uvFor(pc.pos, m.tile || 2), 2));
      const mesh = new THREE.Mesh(geo, pc.col ? m.vcol : m.plain);
      mesh.castShadow = pc.mat !== 'lava' && pc.mat !== 'ash'; mesh.receiveShadow = true;
      mesh.userData = { partId: pc.partId, role: pc.role, mat: pc.mat };
      if (pc.outline && !pbr) {
        // inverted hull: push vertices along normals
        const n = geo.attributes.normal, q = pc.pos, o = new Float32Array(q.length), w = st.outline.width;
        for (let i = 0; i < q.length; i += 3) { o[i] = q[i] + n.array[i] * w; o[i + 1] = q[i + 1] + n.array[i + 1] * w; o[i + 2] = q[i + 2] + n.array[i + 2] * w; }
        const og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.BufferAttribute(o, 3));
        const om = new THREE.Mesh(og, ink); om.userData = { partId: pc.partId, outline: true };
        mesh.add(om);
      }
      root.add(mesh);
      if (!byPart.has(pc.partId)) byPart.set(pc.partId, []);
      byPart.get(pc.partId).push(mesh);
    }
    // glow light from lava surfaces (look only; not exported)
    for (const m of built.markers) if (m.name === 'lava_surface') {
      const L = new THREE.PointLight(0xff6a1a, 420 * (m.radius / 12.6) ** 2, m.radius * 4.8, 1.6);
      L.position.set(m.pos[0], m.pos[1] + 3.2, m.pos[2]);
      root.add(L);
    }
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
      if (om) om.material = id === selected ? selInk : problemParts.has(id) ? badInk : ink;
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
  function pick(ndcX, ndcY) {
    ray.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const hits = ray.intersectObjects(root.children, false);
    return hits.length ? hits[0].object.userData.partId : null;
  }

  function setView(v) {
    camera.fov = v.fov || 40; camera.position.set(...v.pos); camera.lookAt(...v.look); camera.updateProjectionMatrix();
  }
  function resize(w, h) { size = [w, h]; renderer.setSize(w, h); if (composer) composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  // material id pass: each material in its own flat colour (sRGB exact), no outlines, sky or fog
  const ID_COLORS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#ff8000', '#80ff00', '#0080ff', '#ff0080', '#8000ff', '#00ff80', '#ffffff', '#404040', '#ff8080', '#80ff80', '#8080ff', '#c0c000'];
  let idMode = false, idMats = null, idMap = null;
  function setIdMode(on) {
    idMode = !!on;
    if (idMode && !idMats) {
      idMats = {}; idMap = {};
      Object.keys(mats).forEach((k, i) => { const hex = ID_COLORS[i % ID_COLORS.length]; idMap[k] = hex; idMats[k] = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...hexToRgb(hex), THREE.SRGBColorSpace), side: THREE.DoubleSide, fog: false, toneMapped: false }); });
    }
    return idMap;
  }
  function render() {
    if (!idMode) { if (composer) composer.render(); else renderer.render(scene, camera); return; }
    const swapped = [], hidden = [];
    root.traverse((o) => { if (o.isMesh && o.userData.mat && idMats[o.userData.mat]) { swapped.push([o, o.material]); o.material = idMats[o.userData.mat]; } else if (o.isMesh && o.userData.outline && o.visible) { hidden.push(o); o.visible = false; } });
    const sv = sky?.visible, fog = scene.fog, bg = scene.background;
    if (sky) sky.visible = false; scene.fog = null; scene.background = new THREE.Color(0, 0, 0);
    renderer.render(scene, camera);
    for (const [o, m] of swapped) o.material = m; for (const o of hidden) o.visible = true;
    if (sky) sky.visible = sv; scene.fog = fog; scene.background = bg;
  }
  return { renderer, scene, camera, load, highlight, problems, pick, setView, resize, render, setIdMode, get selected() { return selected; } };
}
