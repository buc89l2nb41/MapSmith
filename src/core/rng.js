// Seeded randomness and hashing. Pure JS, no Math.random / Date.
// Everything uses 32-bit integer math (Math.imul) so browser and Node agree bit for bit.

export function hash32(...xs) {
  let h = 0x811c9dc5 | 0;
  for (const x of xs) {
    let v = x | 0;
    h = Math.imul(h ^ v, 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

// mulberry32 stream
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (n) => Math.floor(next() * n),
  };
}

// Sub-seed for one stage, so stages do not share streams.
export const stageSeed = (seed, name) => {
  let h = seed >>> 0;
  for (let i = 0; i < name.length; i++) h = hash32(h, name.charCodeAt(i));
  return h;
};

// FNV-1a over the raw bytes of typed arrays / numbers. Returns 8-hex string.
export function fingerprint(...parts) {
  let h = 0x811c9dc5 >>> 0;
  const eat = (bytes) => {
    for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
  };
  for (const p of parts) {
    if (ArrayBuffer.isView(p)) eat(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
    else if (typeof p === 'number') eat(new Uint8Array(new Float64Array([p]).buffer));
    else eat(new TextEncoder().encode(String(p)));
  }
  return h.toString(16).padStart(8, '0');
}
