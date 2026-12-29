import {querySchema,changeSchema} from '../plugins/board/protocol.ts';
import { deleteSchema } from '../database/delete.ts';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { TspService } from '../tsp/service.ts';
import type { TaskSummaryService } from '../task-summary/service.ts';
import type { MemoryViews } from '../memory-routes.ts';
import type { RecordHandlers } from '../records/handlers.ts';
import { FileError } from '../filesystem/types.ts';
import { turnIdSchema, writeTspSchema } from '../tsp/protocol.ts';
import { getTaskSummarySchema, setTaskSummarySchema } from '../task-summary/protocol.ts';
import { summaryDates, diarySchema } from '../short-memory/protocol.ts';
import { getSkill, skillCatalog, getSkillSchema, catalogSchema, installSkillSchema, installSkill } from '../prompts/skill.ts';
import { getPrompt, taskPromptSchema } from '../prompts/service.ts';
import { readSchema, historySchema, saveSchema, linkSchema } from '../records/protocol.ts';

type Services = MemoryViews & {
  tsp:TspService; tasks:TaskSummaryService; records:RecordHandlers; health:()=>Promise<void>;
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
export function createMcp({tsp,tasks,short,records,health}:Services) {
  const tools = [
    tool('ping_local','Check the AgentMemo database.',z.strictObject({}),true,async()=>{await health();return {ok:true};}),
    tool('get_skill_catalog','Generate Markdown project instructions for the selected local skills. Pass names in display order.',catalogSchema,true,skillCatalog),
    tool('install_skill','Install SKILL.md, or add a Markdown reference to an existing skill by supplying both name and reference (file.md or references/file.md, omit leading ./). Supply exactly one of content (Markdown) or url (raw.githubusercontent.com Markdown). Existing files are never replaced.',installSkillSchema,false,installSkill),
    tool('get_skill','Read SKILL.md by name, or pass reference (file.md or references/file.md, omit leading ./) to read just that Markdown file.',getSkillSchema,true,getSkill),
    tool('get_prompt','Read the task_summary instructions before creating or compressing a Task.',taskPromptSchema,true,x=>getPrompt(x)),
    tool('get_tsp','Read a single experience using an exact decimal Turn ID from the board or task.',z.strictObject({turnId:turnIdSchema}),true,x=>tsp.get(x)),
    tool('write_tsp','Show a draft and obtain user approval before recording. Use a real stable sessionId and turn. Write a concise first-person note covering user expression, understanding, action and outcome. Include relevant taskIds. Reusing sessionId and turn revises the record.',writeTspSchema,false,async x=>({ok:true,turnId:await tsp.write(x)})),
    tool('get_board','Translate the request into projectId, status or inclusive local dates first. Defaults to seven days. Status alone includes inactive work. Use summaries directly and read exact IDs only as needed. Never enumerate notes to filter locally.',querySchema,true,x=>records.board.query(x)),
    tool('set_board_status','Set or clear status for one task or requirement.',changeSchema,false,x=>records.board.change(x)),
    tool('get_task','Resume from summary and new records. includeTSP overrides default expansion of new only.',getTaskSummarySchema,true,x=>tasks.get(x)),
    tool('set_task','Read task_summary first. Omit new during compression to preserve incoming references. Providing both lists replaces membership.',setTaskSummarySchema,false,async x=>({ok:true,taskId:await tasks.set(x)})),
    tool('get_short_memo','Read diary summaries only. Missing summaries remain null. Use get_board for recent work.',
      summaryDates,true,x=>short.summaries(x)),
    tool('set_diary','Create or replace the diary for one calendar date. Include useful reflections in summary.',diarySchema,false,x=>short.setDiary(x)),
    tool('get_note','Read one project, requirement or task with its links. Use get_task for full Task experiences.',readSchema,true,x=>records.read(x)),
    tool('save_note','Create a project (title, summary, content) or requirement (title, content). For edits include id and updatedAt from get_note, plus reason for requirements. Task rename requires id and previous title or null.',saveSchema,false,x=>records.save(x)),
    tool('get_requirement_history','Read prior requirement snapshots with revision reasons. Start with offset 0.',historySchema,true,x=>records.history(x)),
    tool('delete_note','Preview deletion with kind and id. Show affected references and obtain explicit user approval before sending confirmation. Never retry uncertain writes. Summaries and diaries are not rewritten.',deleteSchema,false,x=>records.remove(x)),
    tool('link_notes','Attach or detach a task to a project or requirement, or a parent requirement to a child. Set attach explicitly.',linkSchema,false,x=>records.link(x)),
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
