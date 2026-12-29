import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {createServer} from 'node:net';

const children=[], key=randomUUID(), password=randomUUID();
async function port(){
  const s=createServer();
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  const p=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  return p;
}
const origin=p=>'http://127.0.0.1:'+p;
let api,admin,launch;
function start(command,args,env={}){
  const p=spawn(command,args,{env:{PATH:process.env.PATH,HOME:process.env.HOME,...env},stdio:['ignore','pipe','ignore']});
  children.push(p);
  let out='';
  p.stdout.on('data',data=>out+=data);
  return ()=>out;
}
async function ready(fn){
  for(let i=0;i<120;i++){const result=await fn();if(result)return result;await wait(100)}
  throw Error('Test service did not start');
}
before(async()=>{
  const db=await port();
  start(process.env.SURREAL_BIN||'surreal',['start','--bind','127.0.0.1:'+db,'--user','root','--pass',password,'memory']);
  await ready(()=>fetch(origin(db)+'/health').then(r=>r.ok,()=>false));
  const p=await port(), a=await port();
  api=origin(p);admin=origin(a);
  const output=start(process.execPath,['dist/node/src/start.js'],{SURREAL_URL:origin(db),SURREAL_USER:'root',SURREAL_PASS:password,
    LOCAL_API_KEY:key,PORT:String(p),ADMIN_PORT:String(a),MEMORY_HEADLESS:'1',MEMORY_TIME_ZONE:'Asia/Shanghai'});
  launch=await ready(()=>output().match(/\?token=[a-f0-9]{64}/)?.[0]);
});
after(()=>children.reverse().forEach(p=>p.kill()));
async function call(path,input,expected=200){
  const r=await fetch(api+path,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(input)});
  assert.equal(r.status,expected,path+' returned '+r.status);
  if(r.ok)return r.json();
}
const query=input=>call('/notebook/board',input);

// Public inputs only. Each scenario owns its records and date range.
async function experience(timestamp,summary){
  const {turnId}=await call('/tsp/write',{sessionId:randomUUID(),turn:1,timestamp,summary});
  return turnId;
}
async function project(title){
  const {id}=await call('/notebook/save',{kind:'project',title,summary:'context',content:'private body'});
  return {kind:'project',id};
}
async function task(turnIds,...targets){
  const {taskId:id}=await call('/task/set',{summary:null,summarized:[],new:turnIds});
  const from={kind:'task',id};
  for(const to of targets)await call('/notebook/link',{from,to,attach:true});
  return from;
}
const status=(target,status)=>call('/notebook/board/status',{...target,status});

test('weekly progress uses local event time, includes both boundaries and omits unrelated history',async()=>{
  const active=await project('active');
  const future=await experience('2026-12-27T16:00:00.000Z','future');
  await task([future],await project('inactive'));
  const review=await experience('2026-12-27T15:59:59.999Z','review');
  const earlier=await experience('2026-12-22T00:00:00.000Z','older draft');
  const work=await task([review,earlier,future],active);
  await call('/task/set',{taskId:work.id,summary:'current context',summarized:[earlier],new:[review,future]});
  const opening=await experience('2026-12-20T16:00:00.000Z','independent');
  await experience('2026-12-20T15:59:59.999Z','before range');

  const result=await query({from:'2026-12-21',to:'2026-12-27'});
  assert.deepEqual(result.projects.map(p=>[p.id,p.title,p.summary]),[[active.id,'active','context']]);
  assert.deepEqual(result.projects[0].items.map(i=>[i.id,i.currentSummary,i.latest.turnId,i.latest.summary]),
    [[work.id,'current context',review,'review']]);
  assert.deepEqual(result.independent.map(i=>[i.turnId,i.summary]),[[opening,'independent']]);
  assert.deepEqual(result.unassigned,[]);
  assert.doesNotMatch(JSON.stringify(result),/future|private body|older draft|before range|"summarized"|"new"/);
});

test('editing a requirement preserves its pending status; moving it leaves the note untouched',async()=>{
  const note={kind:'requirement',title:'export',content:'first'};
  const {id}=await call('/notebook/save',note);
  const target={kind:note.kind,id};
  const read=async()=> (await call('/notebook/read',target)).record;
  const before=await read();
  await status(target,'todo');
  await call('/notebook/save',{...note,id,updatedAt:before.updatedAt,content:'second',reason:'clarify'});
  const edited=await read();
  assert.equal(edited.content,'second');
  const pending=await query({status:['todo']});
  assert.deepEqual(pending.unassigned.map(i=>[i.id,i.status]),[[id,'todo']]);
  await status(target,'done');
  assert.deepEqual((await query({status:['todo']})).unassigned,[]);
  assert.deepEqual((await query({status:['done']})).unassigned.map(i=>i.id),[id]);
  const moved=await read();
  assert.deepEqual([moved.title,moved.content,moved.updatedAt],[note.title,'second',edited.updatedAt]);
});

test('compressing a task preserves status; clearing status preserves its activity and links',async()=>{
  const turn=await experience('2026-10-01T00:00:00.000Z','initial');
  const p=await project('compression');
  const work=await task([turn],p);
  await status(work,'doing');
  await call('/task/set',{taskId:work.id,summary:'compressed',summarized:[turn],new:[]});
  const filter={projectId:p.id,status:['doing']};
  assert.deepEqual((await query(filter)).projects[0].items.map(i=>i.id),[work.id]);
  await status(work,null);
  assert.deepEqual((await query(filter)).projects,[]);
  const result=await query({projectId:p.id,from:'2026-10-01',to:'2026-10-01'});
  assert.deepEqual(result.projects[0].items.map(i=>[i.status,i.currentSummary,i.latest.turnId]),[[null,'compressed',turn]]);
  await call('/notebook/board/status',{...p,status:'done'},400);
});

test('a shared requirement reports only the progress of the selected project',async()=>{
  const {id}=await call('/notebook/save',{kind:'requirement',title:'both',content:'shared'});
  const req={kind:'requirement',id};
  await status(req,'doing');
  const a=await project('A'), b=await project('B');
  await task([await experience('2026-11-01T00:00:00.000Z','design')],a,req);
  await task([await experience('2026-11-02T00:00:00.000Z','build')],b,req);
  const filter={from:'2026-11-01',to:'2026-11-02',status:['doing']};
  const progress=async q=>(await query(q)).projects.flatMap(p=>
    p.items.map(i=>[p.title,i.id,i.latest.summary])).sort();
  assert.deepEqual(await progress(filter),[['A',id,'design'],['B',id,'build']]);
  assert.deepEqual(await progress({...filter,projectId:a.id}),[['A',id,'design']]);
});

test('headless provides authenticated data only, separate console serves Board with its own authenticated session',async()=>{
  const auth=await fetch(admin+'/'+launch,{redirect:'manual'});
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(admin+'/board',{headers:{cookie}})).status,404);
  const edit=body=>fetch(admin+'/memory/tasks/edit',{method:'POST',headers:{cookie,Origin:admin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const turn=await experience('2026-03-12T08:00:00Z','edit fixture');
  const {id:taskId}=await task([turn]);
  const input={taskId,summary:'edited',summarized:[turn]};
  const previous={title:null,summary:null,summarized:[]};
  assert.equal((await edit(input)).status,400);
  assert.equal((await edit({...input,new:[]})).status,400);
  assert.equal((await edit({...input,previous})).status,200);
  assert.equal((await edit({...input,summary:'stale',previous})).status,409);
  const local=await port(),base=origin(local);
  start(process.execPath,['dist/admin/console.mjs'],{ADMIN_UPSTREAM:admin,ADMIN_PORT:String(local)});
  const response=await ready(()=>fetch(base+'/board').catch(()=>false));
  assert.equal(response.status,401);
  assert.equal((await fetch(base+'/board',{headers:{cookie}})).status,401);
  const login=await fetch(base+'/'+launch,{redirect:'manual'});
  const session=login.headers.get('set-cookie').split(';')[0];
  const page=await fetch(base+'/board',{headers:{cookie:session}});
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-type'),/^text\/html/);
  const manifest=await fetch(base+'/client-plugins',{headers:{cookie:session}});
  const {pages}=await manifest.json();
  for(const path of ['/','/short']){
    assert.equal((await fetch(base+path,{headers:{cookie:session}})).status,200);
  }
  assert.ok(pages['/short'] && pages['/short']!==pages['/board']);
  const plugin=pages['/board'];
  assert.ok(plugin,'Console must publish the Board plugin');
  const asset=await fetch(base+plugin,{headers:{cookie:session}});
  assert.equal(asset.status,200);
  assert.match(asset.headers.get('content-type'),/javascript/);
  const {id}=await call('/notebook/save',{kind:'requirement',title:'console fixture',content:'independent'});
  await call('/notebook/board/status',{kind:'requirement',id,status:'maintenance'});
  const r=await fetch(base+'/memory/board',{method:'POST',headers:{cookie:session,Origin:base,'Content-Type':'application/json'},body:JSON.stringify({status:["maintenance"]})});
  assert.equal(r.status,200);
  assert.deepEqual((await r.json()).unassigned.map(i=>i.id),[id]);
});

test('MCP returns scoped progress and never substitutes raw notes for missing diaries',async t=>{
  const day='2026-09-08';
  const turn=await experience(day+'T00:00:00.000Z','source text');
  const client=new Client({name:'board-consumer',version:'1'});
  t.after(()=>client.close());
  await client.connect(new StdioClientTransport({
    command:process.execPath,args:['dist/node/src/mcp/stdio.js'],
    env:{AGENT_MEMO_URL:api+'/mcp',LOCAL_API_KEY:key},
  }));
  const names=(await client.listTools()).tools.map(tool=>tool.name);
  assert.ok(!names.includes('list_tasks')&&!names.includes('search_notes'));
  async function read(name,args){
    const result=await client.callTool({name,arguments:args});
    assert.ok(!result.isError,name);
    return JSON.parse(result.content[0].text);
  }
  const progress=await read('get_board',{from:day,to:day});
  assert.deepEqual(progress.independent.map(i=>i.turnId),[turn]);
  assert.deepEqual(await read('get_short_memo',{date:day}),[{date:day,summary:null}]);
  assert.equal((await read('get_tsp',{turnId:turn})).records[0].summary,'source text');
  assert.ok((await client.callTool({name:'get_tsp',arguments:{sessionId:'any'}})).isError);
});

test('progress groups every active task before returning, even across a busy project',async()=>{
  const busy=await project('busy'),quiet=await project('quiet');
  const old=await experience('2026-08-01T00:00:00.000Z','quiet work');
  await task([old],quiet);
  const recent=await experience('2026-08-02T00:00:00.000Z','shared review');
  const ids=[];
  for(let i=0;i<25;i++)ids.push((await task([recent],busy)).id);
  const result=await query({from:'2026-08-01',to:'2026-08-02'});
  assert.deepEqual(result.projects.map(p=>p.id).sort(),[busy.id,quiet.id].sort());
  assert.deepEqual(result.projects.find(p=>p.id===busy.id).items.map(t=>t.id).sort(),ids.sort());
  assert.equal(result.projects.find(p=>p.id===quiet.id).items[0].latest.turnId,old);
});

test('Board previews keep complete Unicode code points at the limit',async()=>{
  const prefix='文'.repeat(318)+'🚀';
  await experience('2026-10-01T02:00:00.000Z',prefix+'甲乙');
  await experience('2026-10-01T01:00:00.000Z',prefix+'甲');
  const {independent}=await query({from:'2026-10-01',to:'2026-10-01'});
  assert.deepEqual(independent.map(item=>item.summary),[prefix+'…',prefix+'甲']);
});

test('pool includes inactive tasks and unlinked requirements until scheduled, excluding completed work',async()=>{
  const work=await task([await experience('2020-01-01T00:00:00Z','old context')]);
  const {id}=await call('/notebook/save',{kind:'requirement',title:'unplanned',content:'scope'});
  const req={kind:'requirement',id};
  const pool=async()=> (await query({pool:true})).unassigned.map(i=>i.id);
  const board=await query({pool:true});
  const old=board.unassigned.find(item=>item.id===work.id);
  assert.equal(old.sourcePreview,'old context');
  assert.equal(old.latest,undefined);
  const before=board.unassigned.map(item=>item.id);
  assert.ok(before.includes(work.id)&&before.includes(id));
  await status(work,'todo');
  await status(req,'done');
  const active=await pool();
  assert.ok(!active.includes(work.id)&&!active.includes(id));
  await status(work,null);
  assert.ok((await pool()).includes(work.id));
  await call('/notebook/board',{pool:true,status:['todo']},400);
});
