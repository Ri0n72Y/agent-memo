import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

test('package exports load the Host and a lazy browser plugin with shared React', async () => {
  const require = createRequire(import.meta.url)
  const host = await import('dsh-agent-memo')
  assert.equal(typeof host.apply, 'function')
  const source = readFileSync(require.resolve('dsh-agent-memo/client'), 'utf8')
  type Registration = { id: string, factory: (resolve: NodeJS.Require) => { apply: unknown } }
  const plugins: Registration[] = []
  const window = { __ModuleLoader__: { load: (plugin: Registration) => plugins.push(plugin) } }
  runInNewContext(source, { window })
  assert.equal(plugins.length, 1)
  assert.equal(plugins[0].id, 'dsh-agent-memo')
  assert.equal(typeof plugins[0].factory(require).apply, 'function')
})
