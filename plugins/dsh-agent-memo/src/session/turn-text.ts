import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Project only user-visible turn content and tool names, never reasoning, arguments, or raw tool results. */
export function turnText(events: readonly SessionEvent[], turn: number): string {
  const start = events.findLastIndex(event => event.type === 'turn/start' && event.data.turn === turn)
  if (start < 0) return ''
  const lines: string[] = []
  for (const event of events.slice(start + 1)) {
    if (event.type === 'turn/end' || event.type === 'turn/start') break
    if (event.type === 'tool/result') {
      lines.push('工具结果：' + (event.data.message.isError ? '失败' : '完成'))
      continue
    }
    if (event.type === 'user/message' || event.type === 'assistant/message') {
      const message = event.type === 'user/message' ? event.data : event.data.message
      const prefix = event.type === 'user/message' ? '用户：' : '我：'
      for (const block of message.content) {
        if (block.type === 'text') lines.push(prefix + block.text)
        if (block.type === 'tool-call') lines.push('工具：' + block.name)
      }
    }
  }
  const text = lines.join('\n')
  return text.length > 24000 ? text.slice(0, 12000) + '\n[…节选…]\n' + text.slice(-12000) : text
}
