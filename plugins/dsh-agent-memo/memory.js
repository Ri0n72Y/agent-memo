import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

export function turnText(events, turn) {
  const start = events.findLastIndex(e => e.type === 'turn/start' && e.data.turn === turn)
  if (start < 0) return ''
  const lines = []
  for (const e of events.slice(start + 1)) {
    if (e.type === 'turn/end' || e.type === 'turn/start') break
    if (e.type === 'tool/result') {
      lines.push('工具结果：' + (e.data.message.isError ? '失败' : '完成'))
      continue
    }
    const user = e.type === 'user/message'
    if (!user && e.type !== 'assistant/message') continue
    const message = user ? e.data : e.data.message
    for (const block of message.content) {
      if (block.type === 'text') lines.push((user ? '用户：' : '我：') + block.text)
      if (block.type === 'tool-call') lines.push('工具：' + block.name)
    }
  }
  const text = lines.join('\n')
  return text.length > 24000 ? text.slice(0,12000)+'\n[…节选…]\n'+text.slice(-12000) : text
}

export async function history(post, sessionId) {
  const pages = []
  let beforeTurn
  do {
    const page = await post('/tsp/get', {sessionId, beforeTurn, limit:20})
    if (!page.records.every(r => r.sessionId === sessionId)) throw Error('Unexpected session')
    pages.push(page.records)
    if (page.nextBeforeTurn != null && !(page.nextBeforeTurn < (beforeTurn ?? Infinity))) throw Error('Invalid cursor')
    beforeTurn = page.nextBeforeTurn
  } while (beforeTurn != null)
  return pages.reverse().flat()
}

const hash = text => createHash('sha256').update(text).digest('hex')
const valid = text => typeof text === 'string' && text.trim() && Buffer.byteLength(text) <= 16384

// One private journal per Host profile. Only pending drafts and derived summaries
// live here. The DSH log owns transcripts and Memo owns committed experiences.
export function journal(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700})
  const data = new Map()
  for (const file of readdirSync(dir)) {
    if (!/^[0-9a-f]{64}\.json$/.test(file)) continue
    const row = JSON.parse(readFileSync(join(dir,file),'utf8'))
    if (hash(row.id)+'.json'!==file) throw Error('Invalid Memo session file')
    data.set(row.id,row)
  }
  return {
    entries: () => Array.from(data.values()),
    read: id => data.get(id) ?? {id,drafts:[],summary:''},
    write(row) {
      const path = join(dir,hash(row.id)+'.json')
      const temp = path+'.'+randomUUID()
      writeFileSync(temp,JSON.stringify(row),{flag:'wx',mode:0o600})
      renameSync(temp,path)
      data.set(row.id,row)
    },
  }
}

export function memory({db,post,generate,delay,notify=()=>{}}) {
  const timers = new Map()
  const cache = new Map()
  async function read(id,force=false) {
    const entry=cache.get(id)
    if (!force && entry && entry.until>Date.now()) return entry.records
    const records=await history(post,id)
    if (!closed && cache.get(id)===entry) {
      for (const [key,value] of cache) if (value.until<=Date.now()) cache.delete(key)
      cache.set(id,{records,until:Date.now()+30000})
    }
    return records
  }
  const jobs = new Map()
  const digestOf = records => hash(JSON.stringify(records.map(r=>[r.turnId,r.summary])))
  let closed = false
  const key = (id,turn) => id+':'+turn
  const find = (id,turn) => db.read(id).drafts.find(d=>d.turn===turn)
  function replace(id,turn,draft) {
    if (closed) return
    const row = db.read(id)
    const others = row.drafts.filter(d=>d.turn!==turn)
    db.write({...row,drafts:draft ? [...others,draft] : others})
    clearTimeout(timers.get(key(id,turn)))
    timers.delete(key(id,turn))
    if (draft?.state==='pending') {
      timers.set(key(id,turn),setTimeout(()=>{
        save(id,turn,draft.version).catch(notify)
      },Math.max(0,draft.due-Date.now())))
    }
  }

  async function refresh(id,records) {
    const row = db.read(id)
    const digest = digestOf(records)
    if (row.digest===digest || closed) return
    if (!row.model) throw Error('No model for this Session')
    if (jobs.has(id)) {
      await jobs.get(id)
      if (!closed) return refresh(id,await history(post,id))
      return
    }
    const task = (async()=>{
      const prefix = records.slice(0,row.count ?? 0)
      const reuse = row.digest===digestOf(prefix) && prefix.length===row.count
      let summary = reuse ? row.summary : ''
      let batch = ''
      const flush = async()=>{
        summary = await generate(row.model,'请用第一人称将本会话经历压缩到 500 字内，保留决定、修订、未决事项和必要索引。',summary+'\n'+batch)
        batch = ''
      }
      for (const r of records.slice(reuse ? prefix.length : 0)) {
        if (batch && batch.length+r.summary.length>20000) await flush()
        batch += '\n'+r.turn+' '+r.summary
      }
      if (batch) await flush()
      if (!closed) db.write({...db.read(id),digest,summary,count:records.length})
    })()
    jobs.set(id,task)
    try { await task } finally { jobs.delete(id) }
  }

  async function save(id,turn,version) {
    const d = find(id,turn)
    if (!d || d.version!==version || d.state==='saving' || !valid(d.summary)) throw Error('Invalid or stale draft')
    replace(id,turn,{...d,state:'saving'})
    try {
      const result = await post('/tsp/create',{sessionId:id,turn,source:'DSH',summary:d.summary,timestamp:d.timestamp})
      if (!result.ok || !result.turnId) throw Error('Unconfirmed')
      replace(id,turn)
    } catch (e) {
      cache.delete(id)
      replace(id,turn,{...d,state:'check'})
      throw e
    }
    cache.delete(id)
    void read(id).then(records=>refresh(id,records)).catch(notify)
  }

  for (const row of db.entries()) for (const d of row.drafts)
    replace(row.id,d.turn,d.state==='saving' ? {...d,state:'check'} : d)

  return {
    close() { closed=true; for (const timer of timers.values()) clearTimeout(timer) },
    async completed(id,turn,timestamp,text,model) {
      if (closed || !text || !Number.isSafeInteger(turn) || turn<1 || find(id,turn)) return
      let summary
      try { if (model) summary = await generate(model,'只为本轮写一条简洁第一人称 TSP，包含用户表达、我的理解、行动及结果。保留关键修正和未完成事项，不要记录凭据、隐私或虚构结果。',text) }
      catch (error) { notify(error) }
      if (closed || find(id,turn)) return
      if (model) db.write({...db.read(id),model})
      replace(id,turn,valid(summary)
        ? {turn,timestamp,summary,version:randomUUID(),state:'pending',due:Date.now()+delay}
        : {turn,timestamp,summary:'',version:randomUUID(),state:'editing'})
    },
    async handle(id,{action,turn,version,summary,force}) {
      if (closed || typeof id!=='string' || !/^dsh:.+/.test(id) || Buffer.byteLength(id)>120) throw Error('Invalid session')
      if (action==='list') {
        let records
        try { records=await read(id,force===true) }
        catch { return {records:[],drafts:db.read(id).drafts,offline:true} }
        for (const d of db.read(id).drafts) {
          if (d.state==='check' && records.some(r=>r.turn===d.turn && r.summary===d.summary)) replace(id,d.turn)
        }
        const row = db.read(id)
        const current = row.digest===digestOf(records)
        return {records,drafts:row.drafts,summary:current ? row.summary : '',updating:jobs.has(id)}
      }
      if (action==='compress') return refresh(id,await read(id,true))
      const d = find(id,turn)
      if (!d || d.version!==version || d.state==='saving') throw Error('Stale draft')
      if (action==='discard') return replace(id,turn)
      if (action==='edit' && valid(summary)) {
        const next={...d,state:'editing',summary,version:randomUUID()}
        replace(id,turn,next)
        return next
      }
      if (action==='save') return save(id,turn,version)
      throw Error('Invalid action')
    }
  }
}
