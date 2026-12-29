import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Read-only acceptance through both transports. Do not display credentials or records.
const client=new Client({name:'memo-check',version:'1.0.0'});
const transport=new StdioClientTransport({
  command:process.execPath,
  args:[fileURLToPath(new URL('./stdio.js',import.meta.url))],
  env:{
    LOCAL_API_KEY:process.env.LOCAL_API_KEY ?? '',
    AGENT_MEMO_URL:process.env.AGENT_MEMO_URL ?? 'http://127.0.0.1:'+(process.env.PORT ?? '3182')+'/mcp',
  },
});
try {
  await client.connect(transport);
  const {tools}=await client.listTools();
  for (const name of ['get_skill','get_skill_catalog','install_skill','get_tsp','get_task','get_short_memo','get_board','set_board_status','save_note','link_notes','delete_note']) {
    if (!tools.some(t=>t.name===name)) throw new Error('Missing tool: '+name);
  }
  const ping=await client.callTool({name:'ping_local',arguments:{}});
  if (ping.isError) throw new Error('Health check failed.');
  if(tools.some(t=>['list_tasks','search_notes'].includes(t.name)))throw Error('Unexpected enumeration tool');
  for(const name of ['get_board','get_short_memo']){
    const result=await client.callTool({name,arguments:{}});
    if(result.isError)throw Error('Discovery failed: '+name);
  }
  console.log('MCP PASS: stdio, HTTP, '+tools.length+' tools, health and records reads');
} finally {
  await client.close();
}
