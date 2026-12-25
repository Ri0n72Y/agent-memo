import { useEffect, useRef, useState } from 'react'
import type { Draft, SessionAction } from '../../protocol.js'

type SessionCall = (request: SessionAction) => Promise<unknown>

function isDraft(value: unknown): value is Draft {
  return value !== null && typeof value === 'object'
    && 'version' in value && typeof value.version === 'string'
    && 'turn' in value && typeof value.turn === 'number'
}

export function DraftCard({ draft, call, refresh }: {
  readonly draft: Draft
  readonly call: SessionCall
  readonly refresh: () => Promise<void>
}) {
  const [value, setValue] = useState(draft.summary)
  const [version, setVersion] = useState(draft.version)
  const [editing, setEditing] = useState(draft.state === 'editing')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const local = useRef(false)
  const localKey = 'memo:' + version

  useEffect(() => {
    if (draft.state !== 'editing') return
    try {
      const saved = sessionStorage.getItem(localKey)
      if (saved !== null) {
        local.current = true
        setValue(saved)
      }
    } catch {
      // Editing remains available when sessionStorage is disabled.
    }
  }, [localKey, draft.state])

  useEffect(() => {
    if (local.current) return
    setValue(draft.summary)
    setVersion(draft.version)
    setEditing(draft.state === 'editing')
  }, [draft.summary, draft.version, draft.state])

  async function run(action: 'edit' | 'save' | 'discard'): Promise<void> {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      let currentVersion = version
      if (action === 'edit' || (action === 'save' && value !== draft.summary)) {
        const next = await call({ action: 'edit', turn: draft.turn, version: currentVersion, summary: value })
        if (!isDraft(next)) throw new Error('Invalid draft response')
        currentVersion = next.version
        setVersion(currentVersion)
        setEditing(true)
        local.current = true
        try { sessionStorage.setItem('memo:' + currentVersion, value) } catch { /* Optional local draft recovery. */ }
      }
      if (action !== 'edit') {
        await call({ action, turn: draft.turn, version: currentVersion })
        try { sessionStorage.removeItem('memo:' + currentVersion) } catch { /* Optional local draft recovery. */ }
        local.current = false
      }
      await refresh()
    } catch {
      setError('操作未确认，请刷新核对草稿。')
    } finally {
      setBusy(false)
    }
  }

  const status = draft.state === 'check' ? '待核对'
    : draft.state === 'saving' ? '正在保存'
      : editing ? '编辑中'
        : '将于 ' + new Date(draft.due ?? Date.now()).toLocaleTimeString() + ' 自动保存'

  return <article style={{ padding: 12, border: '1px solid var(--border, currentColor)', borderRadius: 10 }}>
    <strong>第 {draft.turn} 轮 · {status}</strong>
    {editing
      ? <textarea
          value={value}
          placeholder="未生成摘要，请手动填写本轮经历。"
          rows={8}
          aria-label="TSP 正文"
          disabled={busy}
          style={{ width: '100%', resize: 'vertical' }}
          onChange={event => {
            setValue(event.target.value)
            local.current = true
            try { sessionStorage.setItem(localKey, event.target.value) } catch { /* Optional local draft recovery. */ }
          }}
        />
      : <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</p>}
    {error && <p role="alert">{error}</p>}
    <div style={{ display: 'flex', gap: 8 }}>
      {!editing && <button type="button" onClick={() => void run('edit')} disabled={busy}>编辑</button>}
      <button type="button" onClick={() => void run('save')} disabled={busy || draft.state === 'saving' || !value.trim()}>保存</button>
      <button type="button" onClick={() => void run('discard')} disabled={busy || draft.state === 'saving'}>放弃草稿</button>
    </div>
  </article>
}
