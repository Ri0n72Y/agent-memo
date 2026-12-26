import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Journal, JournalRow } from './types.js'

export const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
/** Hold a process-owned SQLite lock. The OS releases it even after a crash. */
export function claimJournal(directory: string): () => void {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(join(directory, '.writer.sqlite'))
  try {
    lock.exec('BEGIN EXCLUSIVE')
  } catch (cause) {
    lock.close()
    throw new Error('Cannot claim Memo journal. Use a separate directory for each DSH profile.', { cause })
  }
  return () => lock.close()
}

/** One private journal per Host profile; committed experiences remain owned by Memo. */
export function journal(directory: string): Journal {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const data = new Map<string, JournalRow>()
  for (const file of readdirSync(directory)) {
    if (!/^[0-9a-f]{64}\.json$/.test(file)) continue
    const row: unknown = JSON.parse(readFileSync(join(directory, file), 'utf8'))
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string'
      || !('drafts' in row) || !Array.isArray(row.drafts)
      || !('summary' in row) || typeof row.summary !== 'string'
      || hash(row.id) + '.json' !== file) {
      throw new Error('Invalid Memo session file')
    }
    data.set(row.id, row as JournalRow)
  }
  return {
    entries: () => Array.from(data.values()),
    read: id => data.get(id) ?? { id, drafts: [], summary: '' },
    write(row) {
      const path = join(directory, hash(row.id) + '.json')
      const temporary = path + '.' + randomUUID()
      writeFileSync(temporary, JSON.stringify(row), { flag: 'wx', mode: 0o600 })
      renameSync(temporary, path)
      data.set(row.id, row)
    },
  }
}
