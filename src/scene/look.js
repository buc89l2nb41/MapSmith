// Draws a map's screen effects in three.js: materials and ground textures, flowing lava, light, fog, sky, bloom, sparks.
// The scene editor uses this file, and every bake copies it next to the map (look.js, textures.js, lavashader.js + look.json
// with the values), so a game shows the same picture. three.js comes in as an argument; nothing else is needed.
// How a game uses it: docs/BUNDLE.md
import { makeTexture } from './textures.js';
import { makeLavaMaterial } from './lavashader.js';

// THREE: the three.js module. addons: { EffectComposer, RenderPass, GTAOPass, UnrealBloomPass, OutputPass, Sky }
//   (only textured styles use them; Sky only the 'real' style).
// style: look.json. lights: { hemi, sun } the game already has (otherwise made here). lite: no ambient occlusion (phones).
// shadowSize: shadow map pixels. aoScale: 0.5 computes ambient occlusion at half size. lava: extra values for makeLavaMaterial.
export function createLook(THREE, addons, { renderer, scene, camera, style: st, lights = {}, lite = false, shadowSize = 4096, aoScale = 1, lava = {} }) {
  const color = (hex) => new THREE.Color(hex);
  const pbr = st.render === 'pbr', painted = !pbr || st.skyMode === 'gradient';
  const added = [], trash = [], timed = [], embers = [];
  const own = (o) => { trash.push(o); return o; };
  const put = (o) => { scene.add(o); added.push(o); return o; };
  const clock = new THREE.Clock(), focus = new THREE.Vector3();
  let composer = null;

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = pbr ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  renderer.toneMappingExposure = pbr ? st.exposure ?? 0.5 : 1;
  if (camera.far < 2200) { camera.far = 2200; camera.updateProjectionMatrix(); } // the sky is 1500 m away

  // --- materials: { plain, vcol (mesh has vertex colours), tile, ownUv } per material name
  const b = st.bands.map((v) => Math.round(v * 255));
  const grad = own(new THREE.DataTexture(new Uint8Array(b.flatMap((v) => [v, v, v, 255])), b.length, 1));
  grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
  const ink = own(new THREE.MeshBasicMaterial({ color: st.outline.color, side: THREE.BackSide }));
  const mats = {}, D = THREE.DoubleSide;
  for (const [k, m] of Object.entries(st.materials)) {
    const col = color(m.color);
    if (!pbr) {
      const t = m.tex ? makeTexture(THREE, m.tex) : null; // toon styles use a texture only for transparent cards (leaves)
      if (t?.alpha) { const c = own(new THREE.MeshToonMaterial({ color: col, map: t.map, gradientMap: grad, side: D, alphaTest: 0.5 })); mats[k] = { plain: c, vcol: c, ownUv: true }; continue; }
      const make = (o) => own(m.kind === 'glow' ? new THREE.MeshBasicMaterial({ ...o, side: D }) : new THREE.MeshToonMaterial({ ...o, gradientMap: grad, side: D }));
      mats[k] = { plain: make({ color: col }), vcol: make({ vertexColors: true }) };
      continue;
    }
    if (m.kind === 'glow') { const g = own(new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: m.glow ?? 2.2, side: D })); mats[k] = { plain: g, vcol: g }; continue; }
    if (m.kind === 'lavaFlow') { const lv = own(makeLavaMaterial(THREE, { ...(st.lava || {}), ...lava })); timed.push(lv); mats[k] = { plain: lv, vcol: lv }; continue; }
    const t = m.tex ? makeTexture(THREE, m.tex) : null;
    const make = (vc) => own(new THREE.MeshStandardMaterial({ color: col, map: t?.map || null, normalMap: t?.normalMap || null, roughness: m.rough ?? 0.9, metalness: m.metal ?? 0, vertexColors: vc, side: D, alphaTest: t?.alpha ? 0.5 : 0 }));
    // textured materials ignore the parts' toon vertex colours (they would darken and oversaturate the texture),
    // unless the style asks for them (vcol: the ground's painted patches, scorch and wear tint the texture)
    const plain = make(false), vcol = make(!t || !!m.vcol);
    if (t && m.vcol) { vcol.color.multiplyScalar(m.vbright ?? 2.2); if (m.plain) plain.color.set(m.plain); }
    mats[k] = { plain, vcol, tile: m.tile || 2, ownUv: !!t?.alpha };
  }

  // --- sky, fog, lights
  const g = own(new THREE.SphereGeometry(1500, 32, 16)), p = g.attributes.position, c = [];
  const [lo, mid, hi] = st.sky.map(color);
  for (let i = 0; i < p.count; i++) { const t = Math.max(0, Math.min(1, p.getY(i) / 500 + 0.15)); const q = t < 0.35 ? lo.clone().lerp(mid, t / 0.35) : mid.clone().lerp(hi, (t - 0.35) / 0.65); c.push(q.r, q.g, q.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const dome = own(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
  let sky, sunDir = st.light.sunDir;
  scene.fog = new THREE.Fog(st.fog.color, st.fog.near, st.fog.far);
  scene.environment = null;
  if (pbr) { // light from the sky itself
    const skyScene = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
    if (painted) skyScene.add(new THREE.Mesh(g, dome));
    else {
      const s = st.sun || {}, v = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - (s.elevation ?? 40)), THREE.MathUtils.degToRad(s.azimuth ?? 200));
      const make = () => { const o = new addons.Sky(), u = o.material.uniforms; own(o.material); own(o.geometry); o.scale.setScalar(2500); u.turbidity.value = s.turbidity ?? 6; u.rayleigh.value = s.rayleigh ?? 1.5; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8; u.sunPosition.value.copy(v); return o; };
      sky = make(); skyScene.add(make());
      sunDir = [v.x * 100, v.y * 100, v.z * 100];
    }
    scene.environment = own(pmrem.fromScene(skyScene)).texture;
    scene.environmentIntensity = painted ? st.envIntensity ?? 0.6 : 1;
    pmrem.dispose();
  }
  put((sky ||= new THREE.Mesh(g, dome)));
  const hemi = lights.hemi || put(new THREE.HemisphereLight()), sun = lights.sun || put(new THREE.DirectionalLight());
  hemi.color.set(st.light.hemiSky); hemi.groundColor.set(st.light.hemiGround); hemi.intensity = st.light.hemiIntensity;
  sun.color.set(st.light.sun); sun.intensity = st.light.sunIntensity; sun.position.set(...sunDir);
  const ext = st.shadowExtent || 45;
  sun.castShadow = true; sun.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 400 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = pbr ? 0.03 : 0;
  // fog starts a little past what the camera looks at: near things stay sharp from any distance, far things fade into
  // the sky colour ('real' keeps its fixed fog)
  const fogSpan = !painted && !st.focusFog ? null : { near: st.fog.near, start: st.fogStart ?? 8, depth: st.fogDepth ?? (st.fog.far - st.fog.near) * 0.8 };

  // --- ambient occlusion and bloom. Textured styles only: on toon styles the ink outline shells darken whole objects
  // (tried 2026-12-02); those get contact shade baked into the ground colours instead (groundshade.js)
  if (pbr) {
    const size = renderer.getSize(new THREE.Vector2());
    composer = own(new addons.EffectComposer(renderer));
    composer.addPass(new addons.RenderPass(scene, camera));
    if (!lite && (st.ao ?? 0.9) > 0) {
      const ao = own(new addons.GTAOPass(scene, camera, size.x, size.y));
      ao.updateGtaoMaterial({ radius: 1.2, distanceFallOff: 1, thickness: 1.5 });
      ao.blendIntensity = Math.min(1, st.ao ?? 0.9);
      if (aoScale !== 1) { const full = ao.setSize.bind(ao); ao.setSize = (w, h) => full(Math.ceil(w * aoScale), Math.ceil(h * aoScale)); }
      // sprites have no normals: left in, each one would darken its whole square
      const hide = ao.overrideVisibility.bind(ao);
      ao.overrideVisibility = () => { hide(); scene.traverse((o) => { if (o.isSprite) o.visible = false; }); };
      composer.addPass(ao);
    }
    if (st.bloom && st.bloom.strength > 0) composer.addPass(own(new addons.UnrealBloomPass(size.clone(), st.bloom.strength, st.bloom.radius, st.bloom.threshold))); // hot things glow past their edges
    composer.addPass(own(new addons.OutputPass()));
  }

  // texture coordinates from the shape: the axis a triangle faces picks the plane (three points per triangle, no index)
  function boxUv(pos, tile) {
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0; i < pos.length; i += 9) {
      const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
      const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
      for (let k = 0; k < 3; k++) { const x = pos[i + k * 3], y = pos[i + k * 3 + 1], z = pos[i + k * 3 + 2], o = (i / 3 + k) * 2; if (ny >= nx && ny >= nz) { uv[o] = x / tile; uv[o + 1] = z / tile; } else if (nx >= nz) { uv[o] = z / tile; uv[o + 1] = y / tile; } else { uv[o] = x / tile; uv[o + 1] = y / tile; } }
    }
    return uv;
  }

  // Give a mesh (or InstancedMesh) the look of a material. outline: cartoon styles draw an ink edge around it.
  function dress(mesh, name, { outline = false } = {}) {
    const m = mats[name] || mats.rock, geo = mesh.geometry;
    mesh.material = geo.attributes.color ? m.vcol : m.plain;
    mesh.castShadow = name !== 'lava' && name !== 'ash'; mesh.receiveShadow = true;
    if (pbr && !m.ownUv && !geo.index) geo.setAttribute('uv', new THREE.BufferAttribute(boxUv(geo.attributes.position.array, m.tile || 2), 2));
    if (!outline || pbr) return mesh;
    // inverted hull: push vertices along normals
    const q = geo.attributes.position.array, n = geo.attributes.normal.array, o = new Float32Array(q.length), w = st.outline.width;
    for (let i = 0; i < q.length; i++) o[i] = q[i] + n[i] * w;
    const og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.BufferAttribute(o, 3));
    const om = mesh.isInstancedMesh ? new THREE.InstancedMesh(og, ink, mesh.count) : new THREE.Mesh(og, ink);
    if (mesh.isInstancedMesh) om.instanceMatrix = mesh.instanceMatrix;
    om.userData.outline = true;
    mesh.add(om);
    return mesh;
  }
  // The same for a mesh from a baked GLB: the file says which material it is and whether it has an ink edge.
  function dressBaked(mesh) {
    const ex = mesh.userData, name = ex.mat, kind = st.materials[name]?.kind;
    return dress(mesh, name, { outline: kind !== 'glow' && kind !== 'lavaFlow' && name !== 'ash' && !ex.vertexColor && !ex.texture });
  }

  // every mesh under a loaded GLB
  function dressAll(root) {
    const list = [];
    root.traverse((o) => { if (o.isMesh) list.push(o); });
    list.forEach(dressBaked);
  }

  // Light and sparks over a lava surface. marker: 'lava_surface' from markers.json. light: a PointLight the game already has.
  function addLava(marker, { light = new THREE.PointLight(), parent = scene } = {}) {
    const pos = marker.pos_m || marker.pos, radius = marker.radius_m ?? marker.radius ?? 12.6;
    light.color.set(0xff6a1a); light.intensity = 420 * (st.lavaLight ?? 1) * (radius / 12.6) ** 2; light.distance = radius * 4.8; light.decay = 1.6;
    light.position.set(pos[0], pos[1] + 3.2, pos[2]);
    if (!light.parent) parent.add(light);
    if (st.embers) parent.add(makeEmbers(pos, radius, st.embers, st.emberSize ?? 0.22, st.emberHeight ?? 16));
    return light;
  }
  // each spark rises, drifts and fades, then starts again
  function makeEmbers(pos, radius, count, size, H) {
    const geo = new THREE.BufferGeometry(), p = new Float32Array(count * 3), seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius; seed.set([Math.cos(a) * r, Math.sin(a) * r, Math.random(), 0.6 + Math.random() * 1.4], i * 4); }
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const dot = document.createElement('canvas'); dot.width = dot.height = 32; const g2 = dot.getContext('2d'); const gr = g2.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(0.3, 'rgba(255,140,40,0.9)'); gr.addColorStop(1, 'rgba(255,60,0,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, 32, 32);
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size, map: new THREE.CanvasTexture(dot), color: new THREE.Color(3, 1.6, 0.6), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    pts.frustumCulled = false;
    pts.userData.tick = (t) => {
      for (let i = 0; i < count; i++) { const x = seed[i * 4], z = seed[i * 4 + 1], ph = seed[i * 4 + 2], sp = seed[i * 4 + 3], f = (t * 0.08 * sp + ph) % 1; p[i * 3] = pos[0] + x + Math.sin(t * 0.7 + ph * 20) * 0.6 * f; p[i * 3 + 1] = pos[1] + f * H; p[i * 3 + 2] = pos[2] + z + Math.cos(t * 0.5 + ph * 13) * 0.6 * f; }
      geo.attributes.position.needsUpdate = true;
    };
    pts.userData.tick(40);
    embers.push(pts);
    return pts;
  }

  // Draw one frame. lookAt: what the camera looks at (Vector3); fog starts behind it.
  function render(lookAt) {
    const t = clock.getElapsedTime();
    for (const m of timed) m.uniforms.uTime.value = t + 40;
    for (const e of embers) e.userData.tick(t);
    if (lookAt) focus.copy(lookAt);
    if (fogSpan) { scene.fog.near = Math.max(fogSpan.near * 0.25, camera.position.distanceTo(focus) + fogSpan.start); scene.fog.far = scene.fog.near + fogSpan.depth; }
    if (composer) composer.render(); else renderer.render(scene, camera);
  }
  // Call after the renderer's size or pixel ratio changed. scale: draw the effects smaller (0.6 to 1) on slow machines.
  function resize(scale = 1) {
    if (!composer) return;
    const s = renderer.getSize(new THREE.Vector2());
    composer.setPixelRatio(renderer.getPixelRatio() * scale);
    composer.setSize(s.x, s.y);
  }
  function clearLava() { for (const e of embers.splice(0)) { e.removeFromParent(); e.geometry.dispose(); e.material.map.dispose(); e.material.dispose(); } }
  function dispose() {
    for (const o of added) scene.remove(o);
    if (!lights.sun) sun.dispose();
    clearLava();
    for (const o of trash) o.dispose?.();
    scene.environment = null;
  }
  resize();
  return { pbr, mats, ink, sky, hemi, sun, lava: timed[0] || null, dress, dressBaked, dressAll, addLava, clearLava, render, resize, dispose };
}
