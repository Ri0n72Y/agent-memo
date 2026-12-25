import type { Draft, TspRecord } from '../protocol.js'

export interface TspPage {
  readonly records: TspRecord[]
  readonly nextBeforeTurn: number | null
}

export interface TspCreateResult {
  readonly ok: boolean
  readonly turnId?: string
}

export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

export interface JournalRow {
  readonly id: string
  readonly drafts: readonly Draft[]
  readonly summary: string
  readonly digest?: string
  readonly count?: number
  readonly model?: ModelRoute
}

export interface Journal {
  entries(): JournalRow[]
  read(id: string): JournalRow
  write(row: JournalRow): void
}

export type Post = <T>(path: '/tsp/get' | '/tsp/create', body: Record<string, unknown>) => Promise<T>
export type Generate = (model: ModelRoute, instruction: string, text: string) => Promise<string>
export type Notify = (error: unknown) => void
