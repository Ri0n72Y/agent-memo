import test from 'node:test'
import assert from 'node:assert/strict'
import { submitDraft, type SessionCall } from '../src/client/draft.ts'
import type { Draft } from '../src/protocol.js'

test('retry after reverting text saves the visible revision and clears local copies', async () => {
  let host: Draft = { turn: 1, summary: 'A', state: 'editing', timestamp: '', version: 'v1' }
  let accepted = host
  const acknowledge = (draft: Draft) => { accepted = draft }
  const copies = new Map([['memo:v1', 'B']])
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    setItem: copies.set.bind(copies), removeItem: copies.delete.bind(copies),
  } })
  let attempts = 0
  const call: SessionCall = async request => {
    if (request.action === 'edit') {
      host = { ...host, summary: request.summary, version: 'v' + (attempts + 2) }
      return host
    }
    if (request.action !== 'save') throw new Error('Unexpected action')
    assert.equal(request.version, host.version)
    if (++attempts === 1) throw new Error('Offline')
    assert.equal(host.summary, 'A')
  }
  try {
    await assert.rejects(submitDraft(call, accepted, 'save', 'B', acknowledge), /Offline/)
    assert.deepEqual([...copies.values()], ['B'])
    await submitDraft(call, accepted, 'save', 'A', acknowledge)
    assert.equal(attempts, 2)
    assert.equal(copies.size, 0)
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
})
