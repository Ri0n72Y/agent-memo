import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import type { memory } from '../memory/service.js'
import { turnText } from './turn-text.js'

export function registerEvents(ctx: Context, service: ReturnType<typeof memory>, warn: () => void): void {
  const starts = new WeakMap<Session, ReturnType<typeof SessionLogOffset>>()
  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/start') starts.set(session, SessionLogOffset(event.seq))
    if (event.type !== 'turn/end' || event.data.reason.kind !== 'completed' ||
      session.header.origin === 'subagent' || session.header.origin === 'side') return

    const modelHeader = session.requestHeader()?.config
    const model: ModelSelection | undefined = modelHeader
      ? { provider: modelHeader.provider, model: modelHeader.model }
      : undefined
    const { turn } = event.data
    const id = 'dsh:' + session.id
    const start = starts.get(session) ?? session.firstLiveSeq
    void session.readEvents(start).then(events =>
      service.completed(id, turn, new Date(event.time).toISOString(), turnText(events, turn), model),
    ).catch(warn)
  })
}
