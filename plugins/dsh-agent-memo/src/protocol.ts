/** Shared JSON contract between the Host service and the browser-side Session panel. */
export interface Draft {
  readonly turn: number
  readonly timestamp: string
  readonly summary: string
  readonly version: string
  readonly state: 'pending' | 'editing' | 'saving' | 'check'
  readonly due?: number
}

export interface TspRecord {
  readonly sessionId: string
  readonly turn: number
  readonly turnId: string
  readonly summary: string
}

export interface SessionView {
  readonly records: readonly TspRecord[]
  readonly drafts: readonly Draft[]
  readonly summary?: string
  readonly updating?: boolean
  readonly offline?: boolean
}

export type SessionAction =
  | { readonly action: 'list'; readonly force?: boolean }
  | { readonly action: 'compress' }
  | { readonly action: 'edit'; readonly turn: number; readonly version: string; readonly summary: string }
  | { readonly action: 'save' | 'discard'; readonly turn: number; readonly version: string }
