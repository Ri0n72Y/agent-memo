import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {memory,journal,turnText,history} from '../memory.js'

const id='dsh:session', time='2026-12-17T17:00:00Z'
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'dsh-test-'))
  const records=[]
  const calls=[]
  const start=()=>{
    const db=journal(dir)
    const service=memory({db,delay:1000,
      generate:async(_,instruction,text)=>text.trim(),
      post:async(path,body)=>{
        if (path==='/tsp/get') return {records:records.filter(r=>r.sessionId===body.sessionId),nextBeforeTurn:null}
        assert.equal(path,'/tsp/create')
        calls.push(body)
        if(records.some(r=>r.turn===body.turn && r.sessionId===body.sessionId)) throw Error('conflict')
        const turnId=String(records.length+1)
        records.push({...body,turnId})
        return {ok:true,turnId}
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
  await s.completed(id,1,time,'original',{})
  await s.completed('dsh:other',1,time,'other',{})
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
  await s.completed(id,1,time,'automatic',{})
  records.push({sessionId:id,turn:1,summary:'manual'})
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
  assert.equal(turnText(events,2),'用户：request\n工具：read\n工具结果：失败\n我：answer')
})

test('history follows exclusive turn cursors and rejects cross-session responses',async()=>{
  const page=turn=>({sessionId:id,turn})
  const result=await history(async(_,q)=>q.beforeTurn===3
    ? {records:[page(1),page(2)],nextBeforeTurn:null}
    : {records:[page(3)],nextBeforeTurn:3},id)
  assert.deepEqual(result.map(r=>r.turn),[1,2,3])
  await assert.rejects(history(async()=>({records:[page(1)]}),'dsh:other'))
})

test('compression reuses a verified prefix and rebuilds after earlier edits',async t=>{
  const {start,records}=fixture(t)
  const session=start()
  for(const turn of [1,2]) {
    await session.completed(id,turn,time,'entry '+turn,{})
    const [d]=(await session.handle(id,{action:'list'})).drafts
    await session.handle(id,{...d,action:'save'})
    await new Promise(resolve=>setImmediate(resolve))
  }
  assert.match((await session.handle(id,{action:'list'})).summary,/1 entry 1\s+2 entry 2/)
  records[0].summary='changed'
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
