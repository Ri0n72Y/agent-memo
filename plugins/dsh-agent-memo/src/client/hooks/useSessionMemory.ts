import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionAction, SessionView } from '../../protocol.js'

export function useSessionMemory(sessionId: string) {
  const [data, setData] = useState<SessionView>()
  const [error, setError] = useState('')
  const serial = useRef(0)
  const reading = useRef(false)
  const sessionKey = 'dsh:' + sessionId

  const call = useCallback(async (request: SessionAction): Promise<unknown> => {
    const response = await fetch(new URL('api/agent-memo/session', document.baseURI), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ ...request, id: sessionKey }),
      signal: AbortSignal.timeout(100000),
    })
    if (!response.ok) throw new Error('Memo request failed: ' + response.status)
    return response.json() as Promise<unknown>
  }, [sessionKey])

  const refresh = useCallback(async (force = false): Promise<void> => {
    const request = ++serial.current
    reading.current = true
    try {
      const next = await call({ action: 'list', force })
      if (request === serial.current && next && typeof next === 'object') {
        setData(next as SessionView)
        setError('offline' in next && next.offline === true ? '无法连接 Memo，仍可编辑本地草稿。' : '')
      }
    } catch {
      if (request === serial.current) setError('会话记忆暂时不可用。')
    } finally {
      if (request === serial.current) reading.current = false
    }
  }, [call])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden && !reading.current) void refresh()
    }, 5000)
    return () => { clearInterval(timer); serial.current++ }
  }, [refresh])

  async function compress(): Promise<void> {
    try {
      await call({ action: 'compress' })
      await refresh()
    } catch {
      setError('摘要生成失败。')
    }
  }

  return { data, error, call, refresh, compress }
}
