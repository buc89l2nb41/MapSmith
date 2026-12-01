// Minimal PNG encoder. deflate(bytes) -> zlib stream is injected (Node: zlib.deflateSync).
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// colorType: 0 gray, 2 rgb, 6 rgba. bitDepth 8 or 16. pixels: Uint8Array (8-bit) or Uint16Array (16-bit), row-major, top row first.
export function encodePNG({ width, height, colorType, bitDepth, pixels }, deflate) {
  const ch = { 0: 1, 2: 3, 6: 4 }[colorType];
  const bpp = ch * (bitDepth / 8);
  const stride = width * bpp;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    if (bitDepth === 8) row.set(pixels.subarray(y * width * ch, (y + 1) * width * ch));
    else for (let k = 0; k < width * ch; k++) { const v = pixels[y * width * ch + k]; row[k * 2] = v >> 8; row[k * 2 + 1] = v & 255; }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = bitDepth; ihdr[9] = colorType; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflate(raw))), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
