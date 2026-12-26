import { useEffect, useRef, useState } from 'react'
import type { Draft } from '../../protocol.js'
import { remember, submitDraft, type SessionCall } from '../draft.js'

export function DraftCard({ draft, call, refresh }: {
  readonly draft: Draft
  readonly call: SessionCall
  readonly refresh: () => Promise<void>
}) {
  const [value, setValue] = useState(draft.summary)
  const [accepted, setAccepted] = useState(draft)
  const [editing, setEditing] = useState(draft.state === 'editing')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const local = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  const localKey = 'memo:' + accepted.version
  const tooLong = new TextEncoder().encode(value).length > 16384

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
    if (local.current) {
      // A lost edit response can leave the Host one version ahead.
      if (uncertain && !busy && draft.version !== accepted.version && draft.summary === value) {
        remember(draft.version, value)
        remember(accepted.version)
        setUncertain(false)
        setAccepted(draft)
      }
      return
    }
    setValue(draft.summary)
    setAccepted(draft)
    setEditing(draft.state === 'editing')
  }, [draft, busy, accepted.version, value, uncertain])

  async function run(action: 'edit' | 'save' | 'discard'): Promise<void> {
    if (busy) return
    setBusy(true)
    setUncertain(false)
    setError('')
    try {
      await submitDraft(call, accepted, action, value, next => {
        local.current = true
        setAccepted(next)
        setEditing(true)
      })
      if (action !== 'edit') local.current = false
      await refresh()
    } catch {
      setUncertain(true)
      setError('操作未确认，请核对草稿后重试。')
      await refresh()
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
            remember(accepted.version, event.target.value)
          }}
        />
      : <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</p>}
    {tooLong && <p role="alert">正文超过 16,384 字节，请缩短后保存。</p>}
    {uncertain && draft.version !== accepted.version && draft.summary !== value && <section>
      <p>当前版本</p><pre>{draft.summary}</pre>
      <button type="button" disabled={busy} onClick={() => {
        remember(accepted.version)
        remember(draft.version, value)
        setAccepted(draft)
        setUncertain(false)
        setError('')
      }}>保留输入，基于当前版本继续编辑</button>
    </section>}
    {error && <p role="alert">{error}</p>}
    <div style={{ display: 'flex', gap: 8 }}>
      {!editing && <button type="button" onClick={() => void run('edit')} disabled={busy}>编辑</button>}
      <button type="button" onClick={() => void run('save')} disabled={busy || draft.state === 'saving' || tooLong || !value.trim()}>保存</button>
      <button type="button" onClick={() => void run('discard')} disabled={busy || draft.state === 'saving'}>放弃草稿</button>
    </div>
  </article>
}
