import { deleteSchema } from '../plugins/notebook/delete.ts';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { TspService } from '../tsp/service.ts';
import type { TaskSummaryService } from '../task-summary/service.ts';
import type { MemoryViews } from '../memory-routes.ts';
import type { Notebook } from '../plugins/notebook/service.ts';
import { FileError } from '../filesystem/types.ts';
import { getSchema, writeTspSchema } from '../tsp/protocol.ts';
import { getTaskSummarySchema, setTaskSummarySchema } from '../task-summary/protocol.ts';
import { getShortMemorySchema, listTasksSchema, diarySchema } from '../short-memory/protocol.ts';
import { getSkillSchema, catalogSchema, installSkillSchema, installSkill } from '../prompts/skill.ts';
import { getPrompt, taskPromptSchema } from '../prompts/service.ts';
import { searchSchema, readSchema, historySchema, saveSchema, linkSchema } from '../plugins/notebook/protocol.ts';

type Services = MemoryViews & {
  tsp:TspService; tasks:TaskSummaryService; notebook:Notebook; health:()=>Promise<void>;
};

/** Derive discovery from the same input validators used to execute the operation. */
function tool<S extends z.ZodType>(name:string, description:string, schema:S, readOnlyHint:boolean,
  run:(value:z.output<S>)=>Promise<unknown>) {
  const { $schema:_, ...json } = z.toJSONSchema(schema,{io:'input',target:'draft-7'});
  const spec:Tool = {
    name, description, inputSchema:{...json,type:'object'} as Tool['inputSchema'],
    annotations:{readOnlyHint,openWorldHint:name==='install_skill',...(name==='install_skill'?{destructiveHint:false,idempotentHint:false}:{}),...(name==='delete_note'?{destructiveHint:true,idempotentHint:false}:{})},
  };
  return {spec, execute:async (args:unknown) => {
    const input = schema.safeParse(args);
    if (!input.success) throw new FileError(400,'Invalid arguments for '+name+'. Check tools/list.');
    return run(input.data);
  }};
}

/** Stateless Streamable HTTP. Keep service references local to this Cordis generation. */
export function createMcp({tsp,tasks,catalog,short,notebook,health}:Services) {
  const tools = [
    tool('ping_local','Check the memory database.',z.strictObject({}),true,async()=>{await health();return {ok:true};}),
    tool('get_skill_catalog','Generate Markdown project instructions for the selected local skills. Pass names in display order.',catalogSchema,true,async x=>(await getPrompt({name:'skill_catalog',...x})).prompt),
    tool('install_skill','Install one SKILL.md in the local library. Supply exactly one of content (Markdown) or url (raw.githubusercontent.com SKILL.md). Existing files are never replaced.',installSkillSchema,false,installSkill),
    tool('get_skill','Read the local SKILL.md by the skill name in the project instructions.',getSkillSchema,true,async x=>(await getPrompt(x)).prompt),
    tool('get_prompt','Read the task_summary instructions before creating or compressing a Task.',taskPromptSchema,true,x=>getPrompt(x)),
    tool('get_tsp','Read by turnId, sessionId and turn, session page, or source/time range. Turn IDs are decimal strings.',getSchema,true,x=>tsp.get(x)),
    tool('write_tsp','Show a draft and obtain user approval before recording. Use a real stable sessionId and turn. Write a concise first-person note covering user expression, understanding, action and outcome. Include relevant taskIds. Reusing sessionId and turn revises the record.',writeTspSchema,false,async x=>({ok:true,turnId:await tsp.write(x)})),
    tool('list_tasks','Page by UUID with afterTaskId, or request chronological order.',listTasksSchema,true,x=>catalog.listTasks(x)),
    tool('get_task','Resume from summary and new records. includeTSP overrides default expansion of new only.',getTaskSummarySchema,true,x=>tasks.get(x)),
    tool('set_task','Read task_summary first. Omit new during compression to preserve incoming references. Providing both lists replaces membership.',setTaskSummarySchema,false,async x=>({ok:true,taskId:await tasks.set(x)})),
    tool('get_short_memory','Recover yesterday and today, a date or a range. Use raw for sources and format json for structured references.',getShortMemorySchema,true,x=>short.get(x)),
    tool('set_diary','Create or replace the diary for one calendar date. Include useful reflections in summary.',diarySchema,false,x=>short.setDiary(x)),
    tool('search_notes','Find project, requirement or task notes by keyword. Use empty query for all and offset 0, 10, ...',searchSchema,true,x=>notebook.search(x)),
    tool('get_note','Read one project, requirement or task with its links. Use get_task for full Task experiences.',readSchema,true,x=>notebook.read(x)),
    tool('save_note','Create a project (title, summary, content) or requirement (title, content). For edits include id and updatedAt from get_note, plus reason for requirements. Task rename requires id and previous title or null.',saveSchema,false,x=>notebook.save(x)),
    tool('get_requirement_history','Read prior requirement snapshots with revision reasons. Start with offset 0.',historySchema,true,x=>notebook.history(x)),
    tool('delete_note','Preview deletion with kind and id. Show affected references and obtain explicit user approval before sending confirmation. Never retry uncertain writes. Summaries and diaries are not rewritten.',deleteSchema,false,x=>notebook.remove(x)),
    tool('link_notes','Attach or detach a task to a project or requirement, or a parent requirement to a child. Set attach explicitly.',linkSchema,false,x=>notebook.link(x)),
  ];
  return async (request:Request) => {
    // No browser origins are trusted for the machine API.
    if (request.headers.has('origin')) return new Response('Forbidden',{status:403});
    if (request.method!=='POST') return new Response(null,{status:405,headers:{Allow:'POST'}});
    const server = new Server({name:'agent-memo',version:'1.0.0'},{capabilities:{tools:{}}});
    server.setRequestHandler(ListToolsRequestSchema,async()=>({tools:tools.map(t=>t.spec)}));
    server.setRequestHandler(CallToolRequestSchema,async ({params})=>{
      try {
        const operation = tools.find(t=>t.spec.name===params.name);
        if (!operation) throw new FileError(400,'Unknown tool.');
        const result = await operation.execute(params.arguments ?? {});
        return {content:[{type:'text',text:typeof result==='string' ? result : JSON.stringify(result)}]};
      } catch (err) {
        const text = err instanceof FileError ? err.status+' '+err.message : 'Operation failed. Verify state before retrying writes.';
        return {isError:true,content:[{type:'text',text}]};
      }
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator:undefined, enableJsonResponse:true, maxRequestBodySize:2*1024*1024,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } finally { await server.close(); }
  };
}
