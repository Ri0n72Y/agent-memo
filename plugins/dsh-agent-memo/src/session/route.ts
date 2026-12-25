import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { SessionAction } from '../protocol.js'
import type { memory } from '../memory/service.js'

function isSessionAction(value: unknown): value is SessionAction {
  if (!value || typeof value !== 'object' || !('action' in value)) return false
  if (value.action === 'list') return !('force' in value) || typeof value.force === 'boolean'
  if (value.action === 'compress') return true
  if (!('turn' in value) || typeof value.turn !== 'number' || !Number.isSafeInteger(value.turn)
    || !('version' in value) || typeof value.version !== 'string') return false
  if (value.action === 'edit') return 'summary' in value && typeof value.summary === 'string'
  return value.action === 'save' || value.action === 'discard'
}

export function registerRoute(ctx: Context, service: ReturnType<typeof memory>): void {
  ctx.inject(['connection'], scope => {
    scope.connection.fetch.register({
      path: '/api/agent-memo/session',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
        if (mediaType !== 'application/json') return new Response(null, { status: 415 })
        try {
          const body: unknown = await request.json()
          if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string' || !isSessionAction(body)) {
            return Response.json({ error: 'Invalid request' }, { status: 400 })
          }
          const { id, ...action } = body
          const result = await service.handle(id, action)
          return Response.json(result ?? null, { headers: { 'Cache-Control': 'no-store' } })
        } catch {
          return Response.json({ error: '无法完成操作，请核对草稿及服务状态。' }, { status: 409 })
        }
      },
    })
  })

}
