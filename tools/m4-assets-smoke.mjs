// M4 check: asset tools through a real stdio MCP client (needs the editor server). Saves images to media/m4/.
//   node tools/m4-assets-smoke.mjs
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const OUT = 'media/m4';
fs.mkdirSync(OUT, { recursive: true });
const NL = String.fromCharCode(10);
const c = new Client({ name: 'm4', version: '1' });
await c.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env: { ...process.env }, stderr: 'ignore' }));
const log = [];
const call = async (name, args, save) => {
  const t0 = performance.now();
  const r = await c.callTool({ name, arguments: args });
  const ms = Math.round(performance.now() - t0);
  const texts = r.content.filter((x) => x.type === 'text').map((x) => x.text).join(NL);
  r.content.filter((x) => x.type === 'image').forEach((im, k) => fs.writeFileSync(path.join(OUT, `${save}${k ? '_' + k : ''}.jpg`), Buffer.from(im.data, 'base64')));
  console.log(`- ${name} ${r.isError ? '실패' : '성공'} ${ms} ms: ${texts.split(NL).slice(0, 5).join(' / ').slice(0, 260)}`);
  log.push({ name, args, ms, isError: !!r.isError, text: texts.split(NL).slice(0, 14) });
  return r;
};
await call('scene_assets', {});
await call('asset_render', { id: 'burnt_tree' }, 'burnt_tree_before');
await call('scene_patch', { ops: [{ op: 'asset', id: 'burnt_tree', params: { girth: 0.55, height: 2.8 } }, { op: 'note', text: '탄 나무를 더 굵고 짧게 (굵기 0.3→0.55 m, 키 4→2.8 m)', parts: ['burnt_trees'] }] });
await call('asset_render', { id: 'burnt_tree' }, 'burnt_tree_after');
await call('scene_patch', { ops: [{ op: 'asset', id: 'burnt_tree', params: { height: 30 } }] });
await call('scene_check', {});
await call('scene_undo', {});
await call('asset_reload', {});
await call('scene_patch', { ops: [{ op: 'asset', id: 'lava_crystal', gen: 'lavaCrystal', params: { spikes: 6, height: 1.8 } }, { op: 'add', part: 'scatter', id: 'crystals', params: { asset: 'lava_crystal', count: 18, rMin: 25, rMax: 40, scaleMin: 0.8, scaleMax: 1.6 } }], render: ['hero', 'edge'] }, 'with_crystals');
await call('asset_render', { id: 'lava_crystal' }, 'lava_crystal');
await call('scene_check', {});
fs.writeFileSync(path.join(OUT, 'smoke.json'), JSON.stringify(log, null, 2));
await c.close();
