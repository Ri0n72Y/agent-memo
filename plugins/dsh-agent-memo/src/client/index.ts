import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { SessionMemoryPanel } from './components/SessionMemoryPanel.js'

export const inject = ['slots', 'sidebarRightTabs']

export function apply(ctx: Context): void {
  const id = 'dsh-agent-memo'
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id,
    kind: 'agent-memo',
    title: () => '会话记忆',
    guide: [{ id: 'open', order: 35, title: () => '会话记忆', description: () => '查看本会话的 TSP 和压缩摘要' }],
  }), 'dsh-agent-memo: tab type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab',
    key: id,
  }, SessionMemoryPanel)), 'dsh-agent-memo: tab body')
}
