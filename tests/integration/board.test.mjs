import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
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
const window={from:'2026-12-21',to:'2026-12-27'};
test('weekly progress selects the last local-day event per task and independent work',async()=>{
  async function turn(n,time,summary){
    return (await call('/tsp/write',{sessionId:'board-test',turn:n,timestamp:time,summary})).turnId;
  }
  const a=await turn(1,'2026-12-20T16:00:00.000Z','opening');
  const b=await turn(2,'2026-12-27T15:59:59.000Z','review');
  const c=await turn(3,'2026-12-27T16:00:00.000Z','future');
  await turn(4,'2026-12-22T00:00:00.000Z','independent');
  for(const [title,ids] of [['active',[a,b,c]],['inactive',[c]]]){
    const project=await call('/notebook/save',{kind:'project',title,summary:'context',content:'private body'});
    const task=await call('/task/set',{summary:'current context',summarized:ids,new:[]});
    await call('/notebook/link',{from:{kind:'task',id:task.taskId},to:{kind:'project',id:project.id},attach:true});
  }
  const result=await query(window);
  assert.deepEqual(result.projects.map(p=>p.title),['active']);
  assert.deepEqual(result.projects[0].items.map(i=>[i.currentSummary,i.latest.turnId,i.latest.summary]),[['current context',b,'review']]);
  assert.deepEqual(result.independent.map(i=>i.summary),['independent']);
  assert.doesNotMatch(JSON.stringify(result),/future|private body|opening/);
});
test('status and prose change independently, including pending requirements without activity',async()=>{
  const note={kind:'requirement',title:'export',content:'first'};
  const {id}=await call('/notebook/save',note);
  const target={kind:note.kind,id};
  const before=await call('/notebook/read',target);
  await call('/notebook/board/status',{...target,status:'todo'});
  assert.deepEqual(await call('/notebook/read',target),before);
  await call('/notebook/save',{...note,id,updatedAt:before.record.updatedAt,content:'second',reason:'clarify'});
  assert.deepEqual((await query({status:['todo']})).unassigned.map(i=>i.id),[id]);
  await call('/notebook/board/status',{...target,status:'done'});
  assert.deepEqual((await query({status:['todo']})).unassigned,[]);
  await call('/notebook/board/status',{...target,kind:'project',status:'done'},400);
});
test('headless provides authenticated data only, separate console serves Board with the same session',async()=>{
  const auth=await fetch(admin+'/'+launch,{redirect:'manual'});
  const cookie=auth.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(admin+'/board',{headers:{cookie}})).status,404);
  const local=await port(),base=origin(local);
  start(process.execPath,['dist/admin/console.mjs'],{ADMIN_UPSTREAM:admin,ADMIN_PORT:String(local)});
  const response=await ready(()=>fetch(base+'/board').catch(()=>false));
  assert.equal(response.status,401);
  assert.equal((await fetch(base+'/board',{headers:{cookie}})).status,401);
  const login=await fetch(base+'/'+launch,{redirect:'manual'});
  const session=login.headers.get('set-cookie').split(';')[0];
  assert.match(await (await fetch(base+'/board',{headers:{cookie:session}})).text(),/data-client-build/);
  const {id}=await call('/notebook/save',{kind:'requirement',title:'console fixture',content:'independent'});
  await call('/notebook/board/status',{kind:'requirement',id,status:'maintenance'});
  const r=await fetch(base+'/memory/board',{method:'POST',headers:{cookie:session,Origin:base,'Content-Type':'application/json'},body:JSON.stringify({status:["maintenance"]})});
  assert.deepEqual((await r.json()).unassigned.map(i=>i.id),[id]);
});

test('shared requirements report progress within their own project; task edits preserve status',async()=>{
  const req=await call('/notebook/save',{kind:'requirement',title:'both',content:'shared'});
  await call('/notebook/board/status',{kind:'requirement',id:req.id,status:'doing'});
  for(const turn of [1,2]){
    const {turnId}=await call('/tsp/write',{sessionId:'two-projects',turn,timestamp:'2026-12-2'+turn+'T12:00:00.000Z',summary:'step '+turn});
    const {taskId:id}=await call('/task/set',{summary:null,summarized:[],new:[turnId]});
    const from={kind:'task',id};
    await call('/notebook/board/status',{...from,status:'doing'});
    await call('/task/set',{taskId:id,summary:'changed',summarized:[turnId],new:[]});
    assert.ok((await query({status:['doing']})).unassigned.some(i=>i.id===id));
    await call('/notebook/board/status',{...from,status:null});
    assert.ok(!(await query({status:['doing']})).unassigned.some(i=>i.id===id));
    const project=await call('/notebook/save',{kind:'project',title:'P'+turn,summary:'context',content:'body'});
    for(const to of [{kind:'project',id:project.id},{kind:'requirement',id:req.id}])await call('/notebook/link',{from,to,attach:true});
  }
  const {projects}=await query({...window,status:['doing']});
  assert.deepEqual(projects.map(p=>[p.title,p.items[0].latest.summary]).sort(),[['P1','step 1'],['P2','step 2']]);
});
test('model-facing discovery works through both MCP transports',()=>{
  execFileSync(process.execPath,['dist/node/src/mcp/check.js'],{env:{...process.env,AGENT_MEMO_URL:api+'/mcp',LOCAL_API_KEY:key},timeout:15000,stdio:'ignore'});
});
