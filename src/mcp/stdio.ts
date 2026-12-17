import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

/** Forward only discovery and tool calls. No database startup, credentials in argv or stdout logging. */
async function start() {
  const key=process.env.LOCAL_API_KEY;
  const url=new URL(process.env.AGENT_MEMO_URL ?? 'http://127.0.0.1:3182/mcp');
  if (!key || key.length<32 || url.username || url.password || url.search || url.hash ||
    !(url.protocol==='https:' || (url.protocol==='http:' && ['127.0.0.1','[::1]','localhost'].includes(url.hostname))))
    throw new Error('Invalid configuration.');
  const info={name:'agent-memo-stdio',version:'1.0.0'};
  const remote=new Client(info);
  await remote.connect(new StreamableHTTPClientTransport(url,{
    requestInit:{redirect:'error',headers:{Authorization:'Bearer '+key}},
  }));
  const server=new Server(info,{capabilities:{tools:{}}});
  server.setRequestHandler(ListToolsRequestSchema,async req=>remote.listTools(req.params));
  server.setRequestHandler(CallToolRequestSchema,async req=>remote.callTool(req.params));
  server.onclose=()=>{void remote.close();};
  await server.connect(new StdioServerTransport());
}
start().catch(()=>{
  console.error('Cannot connect to Agent Memo. Check AGENT_MEMO_URL and LOCAL_API_KEY.');
  process.exitCode=1;
});
