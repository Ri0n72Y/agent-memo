import type { Draft, SessionAction } from '../protocol.js'

export type SessionCall = (request: SessionAction) => Promise<unknown>

export function remember(version: string, text?: string): void {
  try {
    const key = 'memo:' + version
    if (text === undefined) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, text)
  } catch {
    // Local recovery is optional.
  }
}

/** Keep the acknowledged text and version together even if the following save fails. */
export async function submitDraft(
  call: SessionCall, draft: Draft, action: 'edit' | 'save' | 'discard',
  value: string, acknowledge: (next: Draft) => void,
): Promise<void> {
  let version = draft.version
  if (action === 'edit' || (action === 'save' && value !== draft.summary)) {
    const next = await call({ action: 'edit', turn: draft.turn, version, summary: value })
    if (!next || typeof next !== 'object' || !('version' in next) || typeof next.version !== 'string'
      || !('turn' in next) || next.turn !== draft.turn || !('summary' in next) || next.summary !== value) {
      throw new Error('Invalid draft response')
    }
    remember(next.version, value)
    if (version !== next.version) remember(version)
    version = next.version
    acknowledge({ ...draft, version, summary: value, state: 'editing' })
  }
  if (action === 'edit') return
  await call({ action, turn: draft.turn, version })
  remember(version)
}
