// Flowing lava for the 'volcanic' style (copied into baked maps too): slow moving crust plates with glowing cracks,
// hot spots that pulse, all in world XZ so it lines up across pieces. Colours go above 1 so the bloom pass picks them up.
// heat: brightness, speed: how fast it flows, crack: seam width, melt: share of open molten pools (0..1),
// crust: the dark plates' two colours (linear rgb)
export function makeLavaMaterial(THREE, { heat = 1, speed = 1, crack = 1, melt = 0.5, crust = [[0.018, 0.009, 0.008], [0.075, 0.03, 0.02]] } = {}) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uHeat: { value: heat }, uSpeed: { value: speed }, uCrack: { value: crack }, uMelt: { value: melt }, uCrustA: { value: new THREE.Vector3(...crust[0]) }, uCrustB: { value: new THREE.Vector3(...crust[1]) } }]);
  return new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uHeat, uSpeed, uCrack, uMelt;
      uniform vec3 uCrustA, uCrustB;
      float T;
      varying vec3 vW;
      #include <fog_pars_fragment>
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int k = 0; k < 5; k++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
      // cellular: x = nearest, y = second nearest
      vec2 cell(vec2 p) { vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); vec2 o = vec2(h21(i + g), h21(i + g + 31.7));
          o = 0.5 + 0.45 * sin(T * 0.25 + 6.2831 * o); float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
        return vec2(d1, d2); }
      void main() {
        T = uTime * uSpeed;
        vec2 p = vW.xz;
        // slow swirl: domain warp drifts with time
        vec2 q = vec2(fbm(p * 0.08 + T * 0.02), fbm(p * 0.08 - T * 0.017 + 5.2));
        vec2 w = p * 0.32 + 3.0 * q;
        vec2 c = cell(w);
        float gap = c.y - c.x;
        float crack = 1.0 - smoothstep(0.0, 0.07 * uCrack, gap);                  // thin bright seams between crust plates
        float rim = (1.0 - smoothstep(0.0, 0.22 * uCrack, gap)) * 0.45;           // glow bleeding into the plate edges
        float lo = 0.9 - 0.64 * uMelt;
        float melt = smoothstep(lo, lo + 0.24, 1.0 - fbm(w * 0.9 + 9.0));    // a few open pools of molten lava
        float pulse = 0.8 + 0.2 * sin(T * 1.3 + fbm(p * 0.2) * 9.0);
        float t = clamp(max(max(crack, rim), melt) * pulse, 0.0, 1.0);
        float grain = fbm(w * 5.0);
        vec3 crust = mix(uCrustA, uCrustB, grain);
        vec3 hot = mix(vec3(0.55, 0.06, 0.01), vec3(1.9, 0.55, 0.06), smoothstep(0.3, 0.8, t));
        hot = mix(hot, vec3(2.8, 1.5, 0.45), smoothstep(0.92, 1.0, t)); // brightest seams
        vec3 col = mix(crust, hot * uHeat, smoothstep(0.08, 0.45, t));
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
  });
}
