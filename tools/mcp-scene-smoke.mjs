// Calls the scene MCP tools through a real stdio client. Starts its own server on 5204 and saves nothing, so the person's maps stay as they are.
//   node tools/mcp-scene-smoke.mjs [outDir]   (renders are saved as JPEG in outDir)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const out = process.argv[2] || 'media/m2/smoke';
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, MAPSMITH_AGENT_FILES: '0', MAPSMITH_PORT: '5204', MAPSMITH_URL: 'http://127.0.0.1:5204' };
const srv = spawn(process.execPath, ['server/server.mjs', '--port', '5204'], { stdio: ['ignore', 'pipe', 'inherit'], env });
await new Promise((r) => srv.stdout.on('data', (d) => String(d).includes('http') && r()));
const c = new Client({ name: 'scene-smoke', version: '1' });
await c.connect(new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], env, stderr: 'inherit' }));
let n = 0;
const call = async (name, args = {}) => {
  const t0 = performance.now();
  const r = await c.callTool({ name, arguments: args });
  const ms = (performance.now() - t0).toFixed(0);
  const texts = r.content.filter((x) => x.type === 'text').map((x) => x.text);
  const imgs = r.content.filter((x) => x.type === 'image');
  imgs.forEach((im, k) => fs.writeFileSync(path.join(out, `${String(++n).padStart(2, '0')}_${name}_${k}.jpg`), Buffer.from(im.data, 'base64')));
  console.log(`- ${name} ${r.isError ? '실패' : '성공'} ${ms} ms${imgs.length ? `, 그림 ${imgs.length}장` : ''}: ${texts.join(' | ').split(String.fromCharCode(10)).slice(0, 4).join(' / ').slice(0, 220)}`);
  return r;
};
console.log('도구', (await c.listTools()).tools.map((t) => t.name).filter((t) => t.startsWith('scene')).join(', '));
await call('scene_get');
await call('scene_parts');
await call('scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { rails: true } }], render: ['play'], select: 'bridge_ne' });
await call('scene_undo');
await call('scene_patch', { ops: [{ op: 'set', id: 'bridge_ne', params: { width: 99 } }] });
await call('scene_undo');
await call('scene_patch', { ops: [{ op: 'add', part: 'ledge', id: 'ledge_south', params: { deg: 70 } }, { op: 'note', text: '곶 하나 더: 남쪽(70°)', parts: ['ledge_south'] }], render: ['hero'], select: 'ledge_south' });
await call('scene_patch', { ops: [{ op: 'set', id: 'nope', params: { a: 1 } }] });
await call('scene_render', { views: ['hero', 'edge'] });
await call('scene_undo');
await call('scene_get');
await c.close();
srv.kill();
