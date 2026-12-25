import type { TspRecord } from '../protocol.js'
import type { Post, TspPage } from '../memory/types.js'

/** Read all TSP pages for one DSH Session, validating session identity and exclusive cursors. */
export async function history(post: Post, sessionId: string): Promise<TspRecord[]> {
  const pages: TspRecord[][] = []
  let beforeTurn: number | undefined
  do {
    const page = await post<TspPage>('/tsp/get', {
      sessionId,
      ...(beforeTurn === undefined ? {} : { beforeTurn }),
      limit: 20,
    })
    if (!Array.isArray(page.records) || !page.records.every(record => record.sessionId === sessionId)) {
      throw new Error('Unexpected TSP session')
    }
    pages.push(page.records)
    if (page.nextBeforeTurn !== null && !(page.nextBeforeTurn < (beforeTurn ?? Infinity))) {
      throw new Error('Invalid TSP cursor')
    }
    beforeTurn = page.nextBeforeTurn ?? undefined
  } while (beforeTurn !== undefined)
  return pages.reverse().flat()
}
