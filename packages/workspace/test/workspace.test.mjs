import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { createWorkspace } from '../dist/index.js'

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-'))
}

test('read/search/resolve/prepare/apply/validate/rollback text transaction', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/a.ts'), 'export const x = 1\nfunction hello() {\n  return x\n}\n')
  const workspace = await createWorkspace({ root })

  const read = await workspace.read({ path: 'src/a.ts' })
  assert.equal(read.content.includes('export const x = 1'), true)

  const search = await workspace.search({ query: 'hello' })
  assert.equal(search.hits.length > 0, true)

  const resolved = await workspace.resolveTarget({ path: 'src/a.ts', target: { exactSnippet: 'export const x = 1' }, expectedMatches: 1 })
  assert.equal(resolved.status, 'resolved')
  if (resolved.status !== 'resolved') return

  const tx = await workspace.prepareEdit({
    operations: [{ targetId: resolved.target.targetId, operation: { type: 'replace_text', oldText: 'export const x = 1', newText: 'export const x = 2' } }],
  })
  assert.equal(tx.status, 'prepared')
  assert.match(tx.diff, /export const x = 2/)

  const applied = await workspace.applyEdit({ transactionId: tx.transactionId })
  assert.equal(applied.status, 'applied')
  assert.match(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8'), /x = 2/)

  const validation = await workspace.validate({ transactionId: tx.transactionId, postconditions: [{ type: 'must_contain', value: 'x = 2' }] })
  assert.equal(validation.ok, true)

  await workspace.rollback({ transactionId: tx.transactionId })
  assert.match(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8'), /x = 1/)
})

test('json patch strategy updates structured data', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'package.json'), '{"name":"demo","version":"0.0.1"}\n')
  const workspace = await createWorkspace({ root })
  const target = await workspace.resolveTarget({ path: 'package.json', target: { lineHint: { startLine: 1, endLine: 1 } } })
  assert.equal(target.status, 'resolved')
  const tx = await workspace.prepareEdit({ operations: [{ targetId: target.status === 'resolved' ? target.target.targetId : undefined, operation: { type: 'json_patch', patches: [{ op: 'replace', path: '/version', value: '0.0.2' }] } }] })
  await workspace.applyEdit({ transactionId: tx.transactionId })
  const parsed = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(parsed.version, '0.0.2')
})

test('batch scheduler supports dependencies and concurrency', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/a.txt'), 'alpha beta')
  await fs.writeFile(path.join(root, 'src/b.txt'), 'beta gamma')
  const workspace = await createWorkspace({ root })
  const batch = await workspace.runBatch({
    concurrency: 2,
    tasks: [
      { id: 'read-a', op: { kind: 'read', input: { path: 'src/a.txt' } } },
      { id: 'search-beta', dependsOn: ['read-a'], op: { kind: 'search', input: { query: 'beta' } } },
    ],
  })
  assert.equal(batch.ok, true)
  assert.equal(batch.results.length, 2)
})
