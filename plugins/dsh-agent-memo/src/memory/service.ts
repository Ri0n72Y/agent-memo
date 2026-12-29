import { randomUUID } from 'node:crypto'
import type { Draft, SessionAction, SessionView, TspRecord } from '../protocol.js'
import type { Journal, Post, Generate, Notify, ModelRoute, TspCreateResult } from './types.js'
import { hash } from './journal.js'
import { history } from '../tsp/history.js'

const valid = (text: unknown): text is string =>
  typeof text === 'string' && text.trim().length > 0 && Buffer.byteLength(text) <= 16384

export function memory(options: {
  readonly db: Journal
  readonly post: Post
  readonly generate: Generate
  readonly delay: number
  readonly notify?: Notify
}) {
  const { db, post, generate, delay, notify = () => undefined } = options
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const cache = new Map<string, { readonly records: TspRecord[]; readonly until: number }>()
  const reads = new Map<string, Promise<TspRecord[]>>()
  const jobs = new Map<string, Promise<void>>()
  let closed = false
  const key = (id: string, turn: number): string => id + ':' + turn
  const digestOf = (records: readonly TspRecord[]): string => hash(JSON.stringify(records.map(record => [record.turnId, record.summary])))
  const find = (id: string, turn: number): Draft | undefined => db.read(id).drafts.find(draft => draft.turn === turn)

  async function read(id: string, force = false): Promise<TspRecord[]> {
    const entry = cache.get(id)
    if (!force && entry && entry.until > Date.now()) return entry.records
    const pending = reads.get(id)
    if (!force && pending) return pending
    const request = history(post, id)
    reads.set(id, request)
    try {
      const records = await request
      if (closed || reads.get(id) !== request) return records
      // Only a current read can confirm a draft. Save completion invalidates earlier reads.
      for (const draft of db.read(id).drafts) {
        if (draft.state === 'check' && records.some(record => record.turn === draft.turn && record.summary === draft.summary)) {
          replace(id, draft.turn)
        }
      }
      for (const [cachedId, value] of cache) if (value.until <= Date.now()) cache.delete(cachedId)
      cache.set(id, { records, until: Date.now() + 30000 })
      return records
    } finally {
      if (reads.get(id) === request) reads.delete(id)
    }
  }

  function replace(id: string, turn: number, draft?: Draft): void {
    if (closed) return
    const row = db.read(id)
    const others = row.drafts.filter(item => item.turn !== turn)
    db.write({ ...row, drafts: draft ? [...others, draft] : others })
    const timerKey = key(id, turn)
    const timer = timers.get(timerKey)
    if (timer !== undefined) clearTimeout(timer)
    timers.delete(timerKey)
    if (draft?.state === 'pending') {
      timers.set(timerKey, setTimeout(() => {
        void save(id, turn, draft.version).catch(notify)
      }, Math.max(0, (draft.due ?? Date.now()) - Date.now())))
    }
  }

  async function refresh(id: string, records: readonly TspRecord[]): Promise<void> {
    const row = db.read(id)
    const digest = digestOf(records)
    if (closed || cache.get(id)?.records !== records) return
    if (!row.model) throw new Error('No model for this Session')
    const active = jobs.get(id)
    if (active) {
      await active
      if (!closed) await refresh(id, await read(id))
      return
    }
    if (row.digest === digest) return
    const task = (async () => {
      const prefix = records.slice(0, row.count ?? 0)
      const reuse = row.digest === digestOf(prefix) && prefix.length === row.count
      let summary = reuse ? row.summary : ''
      let batch = ''
      const flush = async (): Promise<void> => {
        summary = await generate(row.model!, '请用第一人称将本会话经历压缩到 500 字内，保留决定、修订、未决事项和必要索引。', summary + '\n' + batch)
        batch = ''
      }
      for (const record of records.slice(reuse ? prefix.length : 0)) {
        if (batch && batch.length + record.summary.length > 20000) await flush()
        batch += '\n' + record.turn + ' ' + record.summary
      }
      if (batch) await flush()
      if (!closed && cache.get(id)?.records === records) db.write({ ...db.read(id), digest, summary, count: records.length })
    })()
    jobs.set(id, task)
    try {
      await task
    } finally {
      jobs.delete(id)
    }
  }

  async function save(id: string, turn: number, version: string): Promise<void> {
    const draft = find(id, turn)
    if (!draft || draft.version !== version || draft.state === 'saving' || !valid(draft.summary)) {
      throw new Error('Invalid or stale draft')
    }
    replace(id, turn, { ...draft, state: 'saving' })
    try {
      const result = await post<TspCreateResult>('/tsp/create', {
        sessionId: id,
        turn,
        source: 'DSH',
        summary: draft.summary,
        timestamp: draft.timestamp,
      })
      if (!result.ok || !result.turnId) throw new Error('Unconfirmed TSP write')
      replace(id, turn)
    } catch (error) {
      replace(id, turn, { ...draft, state: 'check' })
      throw error
    } finally {
      cache.delete(id)
      reads.delete(id)
    }
    void read(id).then(records => refresh(id, records)).catch(notify)
  }

  for (const row of db.entries()) {
    for (const draft of row.drafts) replace(row.id, draft.turn, draft.state === 'saving' ? { ...draft, state: 'check' } : draft)
  }

  async function handle(id: string, request: Extract<SessionAction, { action: 'list' }>): Promise<SessionView>
  async function handle(id: string, request: Extract<SessionAction, { action: 'compress' }>): Promise<void>
  async function handle(id: string, request: Extract<SessionAction, { action: 'edit' }>): Promise<Draft>
  async function handle(id: string, request: Extract<SessionAction, { action: 'save' | 'discard' }>): Promise<void>
  async function handle(id: string, request: SessionAction): Promise<SessionView | Draft | void>
  async function handle(id: string, request: SessionAction): Promise<SessionView | Draft | void> {
    if (closed || typeof id !== 'string' || !/^dsh:.+/.test(id) || Buffer.byteLength(id) > 120) {
      throw new Error('Invalid session')
    }
    if (request.action === 'list') {
      let records: TspRecord[]
      try {
        records = await read(id, request.force === true)
      } catch {
        return { records: [], drafts: db.read(id).drafts, offline: true }
      }
      const row = db.read(id)
      const current = row.digest === digestOf(records)
      return { records, drafts: row.drafts, summary: current ? row.summary : '', updating: jobs.has(id) }
    }
    if (request.action === 'compress') return refresh(id, await read(id, true))
    const draft = find(id, request.turn)
    if (!draft || draft.version !== request.version || draft.state === 'saving') throw new Error('Stale draft')
    if (request.action === 'discard') { replace(id, request.turn); return }
    if (request.action === 'edit') {
      if (Buffer.byteLength(request.summary) > 16384) throw new Error('Draft too long')
      const next: Draft = { ...draft, state: 'editing', summary: request.summary, version: randomUUID() }
      replace(id, request.turn, next)
      return next
    }
    if (request.action === 'save') return save(id, request.turn, request.version)
    throw new Error('Invalid action')
  }

  return {
    close(): void {
      closed = true
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    },

    async completed(id: string, turn: number, timestamp: string, text: string, model?: ModelRoute): Promise<void> {
      if (closed || !text || !Number.isSafeInteger(turn) || turn < 1 || find(id, turn)) return
      let summary: string | undefined
      try {
        if (model) summary = await generate(model,
          '只为本轮写一条简洁第一人称 TSP，包含用户表达、我的理解、行动及结果。保留关键修正和未完成事项，不要记录凭据、隐私或虚构结果。',
          text)
      } catch (error) {
        notify(error)
      }
      if (closed || find(id, turn)) return
      if (model) db.write({ ...db.read(id), model })
      replace(id, turn, valid(summary)
        ? { turn, timestamp, summary, version: randomUUID(), state: 'pending', due: Date.now() + delay }
        : { turn, timestamp, summary: '', version: randomUUID(), state: 'editing' })
    },

    handle,
  }
}
