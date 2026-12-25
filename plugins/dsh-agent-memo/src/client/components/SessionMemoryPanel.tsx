import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { DraftCard } from './DraftCard.js'
import { useSessionMemory } from '../hooks/useSessionMemory.js'

type PanelProps = PropsRuntime<'sidebar.right.pane.tab'>

export function SessionMemoryPanel({ sessionId }: PanelProps) {
  return <SessionMemoryPanelContent key={sessionId} sessionId={sessionId} />
}

function SessionMemoryPanelContent({ sessionId }: { readonly sessionId: string }) {
  const { data, error, call, refresh, compress } = useSessionMemory(sessionId)
  return <section style={{ height: '100%', overflow: 'auto', padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', alignContent: 'start', gap: 12 }}>
    <header><strong>会话记忆</strong> <button type="button" onClick={() => void refresh(true)}>刷新</button></header>
    {error && <p role="alert">{error}</p>}
    {[...(data?.drafts ?? [])].sort((a, b) => b.turn - a.turn).map(draft =>
      <DraftCard key={draft.turn} draft={draft} call={call} refresh={() => refresh()} />)}
    <details open>
      <summary>压缩摘要</summary>
      <p style={{ whiteSpace: 'pre-wrap' }}>{data?.summary || '暂无摘要'}</p>
      <button type="button" onClick={() => void compress()} disabled={!data || data.updating}>更新摘要</button>
    </details>
    <strong>已保存的 TSP · {data?.records.length ?? 0}</strong>
    {[...(data?.records ?? [])].reverse().map(record =>
      <article key={record.turnId}>
        <small>第 {record.turn} 轮</small>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.summary}</p>
      </article>)}
  </section>
}
