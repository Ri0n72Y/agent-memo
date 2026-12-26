import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-client-connection'

import { Config } from './config.js'
export { Config } from './config.js'
import { registerMemo } from './mcp.js'
import { createGenerator } from './tsp/generate.js'
import { claimJournal, journal } from './memory/journal.js'
import { memory } from './memory/service.js'
import { registerRoute } from './session/route.js'
import { registerEvents } from './session/events.js'

export const inject = ['mcpManager', 'credentials', 'llm', 'connection']

export function apply(ctx: Context, config: Config): void {
  const api = new URL(config.url)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname)
  if (api.username || api.password || api.search || api.hash || api.pathname !== '/' ||
    !(api.protocol === 'https:' || (api.protocol === 'http:' && loopback))) {
    throw new Error('Memo needs an HTTPS or loopback API origin')
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(config.credential)) throw new Error('Invalid credential reference')
  const delay = config.graceSeconds * 1000
  if (!Number.isSafeInteger(delay) || delay < 1000 || delay > 86400000) throw new Error('Invalid graceSeconds')
  const root = join(config.directory, createHash('sha256').update(api.origin + ' ' + config.credential).digest('hex'))
  const lifetime = new AbortController()
  const signal = (milliseconds: number): AbortSignal =>
    AbortSignal.any([lifetime.signal, AbortSignal.timeout(milliseconds)])
  const warn = (): void => ctx.logger.warn('Memo operation failed. Check credentials, model and sidebar drafts.')

  const release = claimJournal(root)
  let service: ReturnType<typeof memory> | undefined
  ctx.effect(() => () => {
    lifetime.abort()
    service?.close()
    release()
  }, 'dsh-agent-memo: lifetime')

  const post = registerMemo(ctx, config, api, signal)
  const generate = createGenerator(ctx, signal)
  service = memory({ db: journal(root), post, generate, delay, notify: warn })

  registerRoute(ctx, service)
  registerEvents(ctx, service, warn)
}
