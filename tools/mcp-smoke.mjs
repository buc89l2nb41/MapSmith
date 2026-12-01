// Calls every MCP tool once through a real stdio client. Needs the editor server (npm start).
//   node tools/mcp-smoke.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const client = new Client({ name: 'smoke', version: '1' });
await client.connect(new StdioClientTransport({ command: 'node', args: ['server/mcp.mjs'], stderr: 'ignore' }));
const tools = (await client.listTools()).tools.map((t) => t.name);
console.log('도구', tools.join(', '));
const call = async (name, args = {}) => {
  const t0 = performance.now();
  const r = await client.callTool({ name, arguments: args });
  const c = r.content[0];
  console.log(`- ${name} ${r.isError ? '실패' : '성공'} ${(performance.now() - t0).toFixed(0)} ms: ${c.type === 'image' ? `PNG ${(c.data.length * 0.75 / 1024).toFixed(0)} KB` : c.text.split('\n')[0].slice(0, 120)}`);
  return r;
};
await call('map_presets');
await call('map_set', { preset: 'field' });
await call('map_patch', { patch: { seed: 2024 } });
await call('map_check');
await call('map_render');
await call('map_get');
await call('map_view', { view: 'hero' });
await call('map_export', { name: 'smoke' });
await call('map_set', { preset: 'field' });
await client.close();
