// Worker thread for the MakerHub plugin: generation can take a few seconds, and terminating the worker is how we cancel.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { generateMap } from '../src/core/generate.js';
import { runChecks } from '../src/check/checks.js';
import { writeExport } from '../src/export/export.mjs';
import { renderTopdown } from '../src/render/topdown.js';
import { encodePNG } from '../src/export/png.js';

const { mode, spec, dir, expectHash } = workerData;
const say = (step, message) => parentPort.postMessage({ type: 'progress', step, message });
const png = (img) => encodePNG({ width: img.width, height: img.height, colorType: 6, bitDepth: 8, pixels: new Uint8Array(img.data.buffer) }, (b) => zlib.deflateSync(b));

say(1, '지형을 만들고 침식하는 중입니다');
const map = generateMap(spec);
say(2, '검사하는 중입니다');
const checks = runChecks(map);
const summary = { name: map.spec.name, hash: map.hash, generateMs: map.totalMs, ok: checks.ok, passed: checks.passed, total: checks.total, items: checks.items.map(({ plan, ...r }) => r) };

if (mode === 'generate') {
  say(3, '파일로 내보내는 중입니다');
  const r = writeExport(map, dir, { checks });
  parentPort.postMessage({ type: 'done', files: Object.keys(r.files), summary: { ...summary, exportMs: r.exportMs } });
} else if (mode === 'render') {
  say(3, '그림을 그리는 중입니다');
  fs.writeFileSync(path.join(dir, 'before.png'), png(renderTopdown(map, { scale: 2, base: true })));
  fs.writeFileSync(path.join(dir, 'after.png'), png(renderTopdown(map, { scale: 2, paths: checks.paths })));
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(summary, null, 2));
  parentPort.postMessage({ type: 'done', files: ['before.png', 'after.png', 'report.json'], summary });
} else if (mode === 'check') {
  const report = { ...summary, expectHash, sameHash: expectHash ? expectHash === map.hash : null };
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  parentPort.postMessage({ type: 'done', files: ['report.json'], summary: report });
}
