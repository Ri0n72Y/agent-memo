import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { Config } from './config.js'

export function registerMemo(ctx: Context, config: Config, api: URL, signal: (ms: number) => AbortSignal) {
  const credential = credentialRef(config.credential)
  ctx.effect(() => ctx.mcpManager.register('agent_memo', {
    transport: 'streamable-http',
    url: api.origin + '/mcp',
    headers: { Authorization: 'Bearer ${credential:' + config.credential + '}' },
  }), 'dsh-agent-memo: MCP server')

  async function post<T>(path: '/tsp/get' | '/tsp/create', data: Record<string, unknown>): Promise<T> {
    const token = (await ctx.credentials.resolve(credential))?.value
    if (!token) throw new Error('Missing Memo credential')
    const response = await fetch(api.origin + path, {
      method: 'POST',
      redirect: 'error',
      signal: signal(15000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!response.ok) throw new Error('Memo HTTP ' + response.status)
    return await response.json() as T
  }

  return post
}
