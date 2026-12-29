import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {memory} from '../lib/memory/service.js'
import {claimJournal,journal} from '../lib/memory/journal.js'
import {turnText} from '../lib/session/turn-text.js'
import {history} from '../lib/tsp/history.js'
import type { TestContext } from 'node:test'
import type { TspRecord } from '../lib/protocol.js'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

const id='dsh:session', time='2026-12-17T17:00:00Z'
function fixture(t: TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'dsh-test-'))
  const records: TspRecord[]=[]
  const calls: Record<string, unknown>[]=[]
  const start=()=>{
    const db=journal(dir)
    const service=memory({db,delay:1000,
      generate:async(_,instruction,text)=>text.trim(),
      post: async <T>(path: '/tsp/get' | '/tsp/create', body: Record<string, unknown>): Promise<T> => {
        if (path==='/tsp/get') return {records:records.filter(r=>r.sessionId===body.sessionId),nextBeforeTurn:null} as T
        assert.equal(path,'/tsp/create')
        calls.push(body)
        if(records.some(r=>r.turn===body.turn && r.sessionId===body.sessionId)) throw Error('conflict')
        const turnId=String(records.length+1)
        records.push({...body,turnId} as TspRecord)
        return {ok:true,turnId} as T
      }})
    t.after(()=>service.close())
    return service
  }
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.timers.enable({apis:['Date','setTimeout'],now:100})
  return {start,records,calls}
}

test('editing pauses auto-save across restarts, stale views cannot write, sessions stay separate',async t=>{
  const {start,calls}=fixture(t)
  const s=start()
  await s.completed(id,1,time,'original',{provider:'test',model:'test'})
  await s.completed('dsh:other',1,time,'other',{provider:'test',model:'test'})
  const [draft]=(await s.handle(id,{action:'list'})).drafts
  const edited=await s.handle(id,{...draft,action:'edit',summary:'revised'})
  s.close()
  const resumed=start()
  t.mock.timers.tick(1200)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(calls.map(r=>r.summary),['other'])
  await assert.rejects(resumed.handle(id,{...draft,action:'save'}))
  await resumed.handle(id,{...edited,action:'save'})
  await new Promise(resolve=>setImmediate(resolve))
  const view=await resumed.handle(id,{action:'list'})
  assert.deepEqual(view.records.map(r=>r.summary),['revised'])
  assert.equal(view.summary,'1 revised')
  assert.equal(view.drafts.length,0)
})

test('a conflicting turn survives intact and is not retried after restart',async t=>{
  const {start,calls,records}=fixture(t)
  const s=start()
  await s.completed(id,1,time,'automatic',{provider:'test',model:'test'})
  records.push({sessionId:id,turn:1,turnId:'manual',summary:'manual'})
  t.mock.timers.tick(1001)
  await new Promise(resolve=>setImmediate(resolve))
  s.close()
  const resumed=start()
  t.mock.timers.tick(5000)
  const view=await resumed.handle(id,{action:'list'})
  assert.equal(calls.length,1)
  assert.equal(view.drafts[0].state,'check')
  assert.equal(view.records[0].summary,'manual')
})

test('turn projection excludes prior messages, reasoning, tool arguments and raw results',()=>{
  const events=[
    {type:'turn/start',data:{turn:1}},
    {type:'user/message',data:{content:[{type:'text',text:'old'}]}},
    {type:'turn/start',data:{turn:2}},
    {type:'user/message',data:{content:[{type:'text',text:'request'}]}},
    {type:'assistant/message',data:{message:{content:[{type:'reasoning',text:'private'},{type:'tool-call',name:'read',args:'secret'}]}}},
    {type:'tool/result',data:{message:{isError:true,content:'private'}}},
    {type:'assistant/message',data:{message:{content:[{type:'text',text:'answer'}]}}},
  ]
  assert.equal(turnText(events as unknown as SessionEvent[],2),'用户：request\n工具：read\n工具结果：失败\n我：answer')
})

test('history follows exclusive turn cursors and rejects cross-session responses',async()=>{
  const page=(turn: number): TspRecord=>({sessionId:id,turn,turnId:String(turn),summary:String(turn)})
  const result=await history(async <T>(_path: '/tsp/get' | '/tsp/create', q: Record<string, unknown>): Promise<T> => (q.beforeTurn===3
    ? {records:[page(1),page(2)],nextBeforeTurn:null}
    : {records:[page(3)],nextBeforeTurn:3}) as T,id)
  assert.deepEqual(result.map(r=>r.turn),[1,2,3])
  await assert.rejects(history(async <T>(_path: '/tsp/get' | '/tsp/create', _query: Record<string, unknown>): Promise<T> => ({records:[page(1)],nextBeforeTurn:null}) as T,'dsh:other'))
})

test('compression reuses a verified prefix and rebuilds after earlier edits',async t=>{
  const {start,records}=fixture(t)
  const session=start()
  for(const turn of [1,2]) {
    await session.completed(id,turn,time,'entry '+turn,{provider:'test',model:'test'})
    const [d]=(await session.handle(id,{action:'list'})).drafts
    await session.handle(id,{...d,action:'save'})
    await new Promise(resolve=>setImmediate(resolve))
  }
  assert.match((await session.handle(id,{action:'list'})).summary ?? '',/1 entry 1\s+2 entry 2/)
  records[0] = { ...records[0], summary: 'changed' }
  assert.equal((await session.handle(id,{action:'list',force:true})).summary,'')
  await session.handle(id,{action:'compress'})
  assert.equal((await session.handle(id,{action:'list'})).summary,'1 changed\n2 entry 2')
})

test('missing model leaves a manual draft without automatically submitting raw input',async t=>{
  const {start,calls}=fixture(t)
  const session=start()
  await session.completed(id,1,time,'private input',undefined)
  t.mock.timers.tick(120000)
  const [draft]=(await session.handle(id,{action:'list'})).drafts
  assert.equal(draft.state,'editing')
  assert.equal(draft.summary,'')
  assert.equal(calls.length,0)
})

test('oversized edits preserve the last accepted draft and version', async t => {
  const service = fixture(t).start()
  await service.completed(id, 1, time, 'input')
  const [draft] = (await service.handle(id, { action: 'list' })).drafts
  const summary = '字'.repeat(5461) + 'a'
  await assert.rejects(service.handle(id, { ...draft, action: 'edit', summary: summary + 'b' }))
  const edited = await service.handle(id, { ...draft, action: 'edit', summary })
  assert.equal(edited.summary, summary)
})

test('another Host cannot recover drafts until their writer releases the directory', t => {
  const dir=mkdtempSync(join(tmpdir(),'memo-owner-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const release=claimJournal(dir)
  try { assert.throws(()=>claimJournal(dir), /separate directory/) }
  finally { release() }
  claimJournal(dir)()
})

test('a read started before a save conflict cannot reconcile its draft', async t => {
  const dir=mkdtempSync(join(tmpdir(),'memo-conflict-'))
  const db=journal(dir)
  const old=Promise.withResolvers<unknown>()
  let first=true
  const page=(summary:string)=>({records:[{sessionId:id,turn:1,turnId:'1',summary}],nextBeforeTurn:null})
  const service=memory({db,delay:10000,generate:async()=> 'draft',
    post:async <T>(path:'/tsp/get'|'/tsp/create'):Promise<T>=>{
      if(path==='/tsp/create') throw Error('conflict')
      if(first){first=false;return await old.promise as T}
      return page('manual revision') as T
    }})
  t.after(()=>{service.close();rmSync(dir,{recursive:true,force:true})})
  await service.completed(id,1,time,'input',{provider:'test',model:'test'})
  const pending=service.handle(id,{action:'list'})
  await assert.rejects(service.handle(id,{...db.read(id).drafts[0],action:'save'}),/conflict/)
  old.resolve(page('draft'))
  await pending
  const view=await service.handle(id,{action:'list',force:true})
  assert.equal(view.records[0]?.summary,'manual revision')
  assert.equal(view.drafts[0]?.state,'check')
})

test('an old empty read cannot replace the history after save', async t => {
  const dir=mkdtempSync(join(tmpdir(),'memo-read-'))
  const db=journal(dir)
  const old=Promise.withResolvers<unknown>()
  const fresh=Promise.withResolvers<unknown>()
  let reads=0
  const service=memory({db,delay:10000,generate:async()=> 'saved',
    post:async <T>(path: '/tsp/get' | '/tsp/create'):Promise<T> => {
      if(path==='/tsp/create') return {ok:true,turnId:'1'} as T
      return await (++reads===1 ? old.promise : fresh.promise) as T
    }})
  t.after(()=>{service.close();rmSync(dir,{recursive:true,force:true})})
  await service.completed(id,1,time,'input',{provider:'test',model:'test'})
  const pending=service.handle(id,{action:'list'})
  await service.handle(id,{...db.read(id).drafts[0],action:'save'})
  old.resolve({records:[],nextBeforeTurn:null})
  await pending
  fresh.resolve({records:[{sessionId:id,turn:1,turnId:'1',summary:'saved'}],nextBeforeTurn:null})
  const view=await service.handle(id,{action:'list'})
  assert.equal(view.records[0]?.summary,'saved')
})

test('late history from a prior save cannot overwrite a newer session summary', async t => {
  const dir=mkdtempSync(join(tmpdir(),'memo-order-'))
  const db=journal(dir)
  const old=Promise.withResolvers<unknown>()
  const records:TspRecord[]=[]
  let reads=0
  const service=memory({db,delay:10000,generate:async(_,__,text)=>text.trim(),
    post:async <T>(path:'/tsp/get'|'/tsp/create',body:Record<string,unknown>):Promise<T>=>{
      if(path==='/tsp/get') return (++reads===1 ? await old.promise : {records:[...records],nextBeforeTurn:null}) as T
      const turnId=String(records.length+1)
      records.push({...body,turnId} as TspRecord)
      return {ok:true,turnId} as T
    }})
  t.after(()=>{service.close();rmSync(dir,{recursive:true,force:true})})
  for(const turn of [1,2]){
    await service.completed(id,turn,time,'entry '+turn,{provider:'test',model:'test'})
    await service.handle(id,{...db.read(id).drafts[0],action:'save'})
  }
  await new Promise(resolve=>setImmediate(resolve))
  old.resolve({records:records.slice(0,1),nextBeforeTurn:null})
  await new Promise(resolve=>setImmediate(resolve))
  assert.match((await service.handle(id,{action:'list'})).summary??'',/2 entry 2/)
})
